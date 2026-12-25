// Two questions a decision receipt cannot answer by itself, both read from the chain:
//
//   checkDecisionOnLedger(decision)      the payment this decision is about: did it settle anyway?
//                                        not_observed | observed | unknown, always with the range read
//   compareReceipts(decision, payment)   what the policy was asked to authorize next to what was
//                                        paid, field by field, joined by the attempt id
//
// Neither one decides who is right. Format and limits: docs/ledger-check-v1.md.
// No keys, no writes and no Node-only APIs: runs in Node and in the browser.

import {
  NETWORKS, TOKEN_PROGRAM, TOKEN_2022_PROGRAM, MEMO_PROGRAM, MEMO_V1_PROGRAM,
  ata, attemptOf, getTx, paymentAttemptOf, rpcCall, verifyBinding,
} from "../verify-svm-core.mjs";
import { verifyDecision } from "./decision.mjs";

export const LEDGER_STATUSES = Object.freeze(["not_observed", "observed", "unknown"]);
export const UNKNOWN_REASONS = Object.freeze(["wrong_network", "range_not_covered", "too_many_transactions", "unreadable_transaction", "rpc_error"]);

/**
 * A decision receipt carries no date, but none can be older than its own format, first published on
 * this day. Without `since`, "not observed" needs a node whose history reaches back this far.
 */
export const DECISION_FORMAT_FROM = "2026-11-27T00:00:00Z";

const PAGE = 1000;
const iso = (seconds) => (typeof seconds === "number" ? new Date(seconds * 1000).toISOString() : null);
const text = new TextEncoder();
/** How getSignaturesForAddress writes one memo: its length in bytes, then the text. */
const memoEntry = (memo) => `[${text.encode(memo).length}] ${memo}`;
const TOKEN_PROGRAMS = [TOKEN_PROGRAM, TOKEN_2022_PROGRAM];
const MEMO_PROGRAMS = [MEMO_PROGRAM, MEMO_V1_PROGRAM];

/**
 * The token transfers and Memos of a jsonParsed getTransaction result, top level and inner.
 * `authority` is who moved the money and `source` whose account it left: they differ with a delegate.
 * `known` maps token accounts to their { owner, mint }, for a node that leaves the balances out.
 */
export function readTransfers(tx, known = new Map()) {
  const msg = tx.transaction.message;
  const keys = msg.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey));
  const balances = [...(tx.meta?.postTokenBalances ?? []), ...(tx.meta?.preTokenBalances ?? [])];
  const balanceOf = (account) => ({ ...known.get(account), ...balances.find((b) => keys[b.accountIndex] === account) });
  const all = [
    ...msg.instructions.map((ix, i) => [String(i), ix]),
    ...(tx.meta?.innerInstructions ?? []).flatMap((g) => g.instructions.map((ix, j) => [`${g.index}.${j}`, ix])),
  ];
  const transfers = [], memos = [];
  for (const [index, ix] of all) {
    if (MEMO_PROGRAMS.includes(ix.programId)) { if (typeof ix.parsed === "string") memos.push(ix.parsed); continue; }
    if (!TOKEN_PROGRAMS.includes(ix.programId)) continue;
    const { type, info } = ix.parsed ?? {};
    if (!info || !["transfer", "transferChecked", "transferCheckedWithFee"].includes(type)) continue;
    const from = balanceOf(info.source), to = balanceOf(info.destination);
    transfers.push({
      index,
      from: from.owner ?? info.authority ?? info.multisigAuthority ?? null,
      authority: info.authority ?? info.multisigAuthority ?? null,
      to: to.owner ?? null,
      asset: info.mint ?? to.mint ?? from.mint ?? null,
      amount: String(info.tokenAmount?.amount ?? info.amount),
    });
  }
  return { transfers, memos };
}

/** Which of the terms a transfer changes with respect to what the decision was about. */
const TERMS = ["from", "to", "asset", "amount"];
const differing = (intent, transfer, memos) => [
  ...TERMS.filter((k) => transfer[k] !== intent[k]),
  ...(memos.includes(intent.nonce) ? [] : ["nonce"]),
];

/** False when the node left part of the transaction out: then "the payment is not in it" is not an answer. */
const shownInFull = (tx) => Array.isArray(tx.meta.innerInstructions)
  && [...tx.transaction.message.instructions, ...tx.meta.innerInstructions.flatMap((g) => g.instructions)]
    .every((ix) => typeof ix.programId === "string" && (ix.parsed !== undefined || ![...TOKEN_PROGRAMS, ...MEMO_PROGRAMS].includes(ix.programId)));
/** A transfer with a term the node did not show, and nothing different in the ones it did. */
const couldBe = (intent, transfer) => TERMS.some((k) => transfer[k] === null) && TERMS.every((k) => transfer[k] === null || transfer[k] === intent[k]);

const MIN_SLOT_NOT_REACHED = -32016;
/**
 * One page of history, from a node that has reached `tip`: one that is behind would leave the newest
 * payments out without saying so. It gets a few seconds to catch up before this throws.
 */
async function signaturePage(url, address, tip, before) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rpcCall(url, "getSignaturesForAddress", [address, { limit: PAGE, commitment: "finalized", minContextSlot: tip, ...(before ? { before } : {}) }]);
    } catch (e) { if (e.rpc?.code !== MIN_SLOT_NOT_REACHED || attempt === 3) throw e; }
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
  }
}

/**
 * Newest first, every finalized signature that mentions `address`, back to `fromTime` (seconds).
 * Each page starts at the last signature of the one before. If it is not there, the node does not know
 * that point of the history, and its empty answer is not the end of it.
 */
async function signaturesOf(url, address, fromTime, maxPages, tip) {
  const list = await signaturePage(url, address, tip);
  for (;;) {
    const last = list.at(-1);
    if (list.length < 2 || (typeof last.blockTime === "number" && last.blockTime < fromTime)) return { list, complete: true };
    if (list.length >= maxPages * PAGE) return { list, complete: false };
    const [first, ...older] = await signaturePage(url, address, tip, list.at(-2).signature);
    if (first?.signature !== last.signature) throw new Error("getSignaturesForAddress: the node lost its place in the history");
    if (!older.length) return { list, complete: true };
    list.push(...older);
  }
}

/** The oldest slot this node says it can answer for, and its time. Slot 0 means the whole chain. */
async function historyStart(url) {
  const slot = await rpcCall(url, "getFirstAvailableBlock", []);
  if (slot === 0) return { slot, time: 0 };
  // That exact slot can be a skipped one, which has no time: take the first block from there on.
  const [block] = await rpcCall(url, "getBlocksWithLimit", [slot, 1, { commitment: "finalized" }]);
  return { slot, time: block === undefined ? null : await rpcCall(url, "getBlockTime", [block]) };
}

/**
 * Looks for the payment a decision receipt is about: a finalized transfer by the same payer, to the
 * same payee, of the same asset and amount, with the attempt's nonce as its Memo.
 *
 * @param {object} doc  a nirium-decision-v1 receipt WITH its record (a hash-only one says nothing to look for)
 * @param {object} [o]
 * @param {string} [o.rpc]    RPC URL. Default: the network's public RPC (a browser needs its own for mainnet)
 * @param {string|Date} [o.since]  look only from this moment on, when you know when the decision was made
 * @param {number} [o.maxPages]    pages of 1,000 signatures to read per address before giving up (10)
 * @param {number} [o.maxRelated]  similar payments to read and list (5)
 * @returns {Promise<object>} { status, reason?, detail?, payment?, related, failed, range, read }
 */
export async function checkDecisionOnLedger(doc, { rpc, since, maxPages = 10, maxRelated = 5 } = {}) {
  if (!doc?.record?.intent) throw new Error("checkDecisionOnLedger: needs a decision receipt with its record");
  const decision = await verifyDecision(doc);
  if (!decision.ok) throw new Error(`checkDecisionOnLedger: the decision receipt does not verify (${decision.checks.find((c) => !c.ok).name})`);
  const intent = doc.record.intent;
  const net = NETWORKS[intent.network];
  if (!net) throw new Error(`checkDecisionOnLedger: unsupported network ${intent.network}`);
  const needed = Date.parse(since ?? DECISION_FORMAT_FROM);
  if (Number.isNaN(needed)) throw new Error("checkDecisionOnLedger: since is not a date");
  const neededFrom = Math.floor(needed / 1000);

  const url = rpc || net.rpc;
  const range = { neededFrom: iso(neededFrom), neededBecause: since ? "since" : "format", fromSlot: null, fromTime: null, toSlot: null, toTime: null };
  const out = { related: [], relatedComplete: false, failed: [], range, read: { accounts: [], signatures: 0 } };
  const unknown = (reason, detail) => ({ status: "unknown", reason, ...(detail ? { detail } : {}), ...out });

  try {
    const genesis = await rpcCall(url, "getGenesisHash", []);
    if (intent.network !== `solana:${genesis.slice(0, 32)}`) return unknown("wrong_network", `this node serves solana:${genesis.slice(0, 32)}`);
    // The end of the range is fixed before the history is read, never after.
    const [tip, start] = await Promise.all([rpcCall(url, "getSlot", [{ commitment: "finalized" }]), historyStart(url)]);
    range.toSlot = tip;
    range.fromSlot = start.slot;
    range.fromTime = iso(start.time);
    range.toTime = iso(await rpcCall(url, "getBlockTime", [tip]).catch(() => null));
    if (neededFrom > (range.toTime ? Date.parse(range.toTime) : Date.now()) / 1000) return unknown("range_not_covered", "since is later than the last finalized slot");

    // The payer's wallet signs every payment of its own; its token account also shows one made by a
    // delegate, which never mentions the wallet.
    const programs = intent.asset === net.usdc ? [TOKEN_PROGRAM] : [TOKEN_PROGRAM, TOKEN_2022_PROGRAM];
    const accountsOf = (owner) => Promise.all(programs.map((p) => ata(owner, intent.asset, p)));
    const payerAccounts = [intent.from, ...(await accountsOf(intent.from))].map(String);
    out.read.accounts = payerAccounts;
    const histories = await Promise.all(payerAccounts.map((a) => signaturesOf(url, a, neededFrom, maxPages, tip)));
    const mine = new Map(histories.flatMap((h) => h.list).map((s) => [s.signature, s]));
    out.read.signatures = mine.size;

    const payeeAccounts = (await accountsOf(intent.to)).map(String);
    const known = new Map([[intent.from, payerAccounts.slice(1)], [intent.to, payeeAccounts]].flatMap(([owner, list]) => list.map((a) => [a, { owner, mint: intent.asset }])));
    /** One transaction of the payer: what it moved, the payment if it is in it, and whether the node showed enough to say it is not. */
    const examine = async (s) => {
      const tx = await getTx(url, s.signature, "finalized");
      if (!tx?.meta) return { unread: true, own: [], memos: [] };
      const at = { tx: s.signature, slot: tx.slot, time: iso(tx.blockTime) };
      if (tx.meta.err !== null) return { at, failed: true, own: [], memos: [] };
      const { transfers, memos } = readTransfers(tx, known);
      const own = transfers.filter((t) => t.from === intent.from || t.authority === intent.from);
      return { at, own, memos, match: own.find((t) => differing(intent, t, memos).length === 0), unread: !shownInFull(tx) || own.some((t) => couldBe(intent, t)) };
    };
    const observed = (x) => ({ status: "observed", payment: { ...x.at, memo: intent.nonce, index: x.match.index }, ...out });
    const relate = (x, memo, transfers) => { for (const t of transfers) out.related.push({ ...x.at, memo, to: t.to, amount: t.amount, asset: t.asset, differs: differing(intent, t, x.memos) }); };

    const wanted = memoEntry(intent.nonce);
    const inRange = [...mine.values()].filter((s) => !(typeof s.blockTime === "number" && s.blockTime < neededFrom));
    const sameNonce = inRange.filter((s) => s.memo?.includes(wanted));
    let unreadable = null;
    for (const s of sameNonce) {
      const x = await examine(s);
      if (x.match) return observed(x);
      if (x.failed) out.failed.push({ ...x.at, memo: intent.nonce });
      else if (x.unread) unreadable = s.signature;
      else relate(x, intent.nonce, x.own);
    }

    const doubt = unreadable ? ["unreadable_transaction", unreadable]
      : histories.some((h) => !h.complete) ? ["too_many_transactions", `${mine.size} signatures read`]
      : start.time === null || start.time > neededFrom ? ["range_not_covered", `this node's history starts ${range.fromTime ?? `at slot ${start.slot}`}`]
      : null;

    // The other transactions with the payee. One listed with another Memo is a similar payment: it never
    // changes the answer, and neither does failing to read it. One listed without a Memo has to be read
    // before answering "not observed": a node that does not store Memos lists them all like that.
    const others = inRange.filter((s) => !s.err && !sameNonce.includes(s));
    const noMemo = (s) => typeof s.memo !== "string";
    const payee = await Promise.all(payeeAccounts.map((a) => signaturesOf(url, a, neededFrom, others.some(noMemo) ? maxPages : 1, tip))).catch(() => []);
    const theirs = new Set(payee.flatMap((p) => p.list).map((s) => s.signature));
    let complete = payee.length > 0 && payee.every((p) => p.complete);
    let optional = Math.max(0, maxRelated - out.related.length);
    for (const s of others.filter((s) => theirs.has(s.signature) || (!complete && noMemo(s)))) {
      const must = !doubt && noMemo(s);
      if (!must && optional-- <= 0) { complete = false; continue; }
      let x;
      try { x = await examine(s); } catch (e) { if (must) throw e; complete = false; optional = 0; continue; }
      if (x.match) return observed(x);
      if (x.unread && must) return unknown("unreadable_transaction", s.signature);
      const paid = x.own.filter((t) => t.to === intent.to), room = Math.max(0, maxRelated - out.related.length);
      if (x.unread || paid.length > room) complete = false;
      relate(x, x.memos[0] ?? null, paid.slice(0, room));
    }
    out.relatedComplete = complete;

    if (doubt) return unknown(...doubt);
    return { status: "not_observed", ...out };
  } catch (e) {
    return unknown("rpc_error", String(e?.message ?? e));
  }
}

/** The terms of one payment, as each side states them. `resource` never reaches the chain. */
export const COMPARED_FIELDS = Object.freeze(["network", "from", "to", "asset", "amount", "nonce", "resource"]);

/**
 * What a policy was asked to authorize next to what was paid. Both receipts are verified first, the
 * payment one against the chain; the paid side of every row comes from the transfer itself when it
 * could be read, never from what the payment receipt says about it.
 *
 * relation: "same_attempt"    both receipts give the same attempt id: same payer, payee, asset,
 *                             amount, network, reference and resource
 *           "same_reference"  the same payer used the same reference on the same network, but some
 *                             term changed: `differs` says which
 *           "unrelated"       two different payments; their differences mean nothing
 *
 * @returns {Promise<object>} { relation, outcome, attempts, rows, differs, decision, payment, tx }
 */
export async function compareReceipts(decisionDoc, paymentDoc, { rpc } = {}) {
  const intent = decisionDoc?.record?.intent;
  const p = paymentDoc?.record?.payment;
  if (!intent) throw new Error("compareReceipts: the first receipt must be a decision receipt with its record");
  if (!p) throw new Error("compareReceipts: the second receipt must be a payment receipt");
  const url = rpc || NETWORKS[p.network]?.rpc;
  const [decision, payment, tx] = await Promise.all([
    verifyDecision(decisionDoc),
    verifyBinding(paymentDoc, { rpc }),
    getTx(url, p.tx, "finalized").catch(() => null),
  ]);

  const read = tx ? readTransfers(tx) : null;
  const moved = read?.transfers.find((t) => t.index === String(p.locator?.index)) ?? null;
  const statedNonce = p.x402?.nonce ?? p.memo ?? null;
  const onChain = moved && tx.meta?.err === null
    ? { network: p.network, from: moved.from, to: moved.to, asset: moved.asset, amount: moved.amount, nonce: read.memos.includes(statedNonce) ? statedNonce : read.memos[0] ?? null }
    : null;
  const stated = { network: p.network, from: p.from, to: p.to, asset: p.asset, amount: p.amount, nonce: statedNonce, resource: p.x402?.resource ?? null };

  const attempts = { decision: attemptOf(intent), payment: paymentAttemptOf(p) ?? null };
  const paid = { ...stated, ...(onChain ?? {}) };
  const rows = COMPARED_FIELDS.map((field) => ({
    field, authorized: intent[field], receipt: stated[field], chain: onChain?.[field] ?? null,
    // null: one side does not state it (a direct transfer has no resource), so there is nothing to compare.
    equal: paid[field] === null ? null : paid[field] === intent[field],
  }));
  const relation = attempts.payment === attempts.decision ? "same_attempt"
    : intent.network === paid.network && intent.from === paid.from && intent.nonce === paid.nonce ? "same_reference"
    : "unrelated";
  return {
    relation, outcome: decisionDoc.record.decision?.outcome ?? null, attempts, rows,
    differs: rows.filter((r) => r.equal === false).map((r) => r.field),
    decision, payment, tx: { signature: p.tx, read: onChain !== null, slot: tx?.slot ?? null, time: iso(tx?.blockTime) },
  };
}
