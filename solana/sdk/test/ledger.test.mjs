// checkDecisionOnLedger and compareReceipts against a small in-memory chain (no network). The
// receipts are the real ones of the 23 Dec 2026 devnet self-test.

import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkDecisionOnLedger, compareReceipts, readTransfers, DECISION_FORMAT_FROM } from "../ledger.mjs";
import { ata, TOKEN_PROGRAM, MEMO_PROGRAM, MEMO_V1_PROGRAM } from "../../verify-svm-core.mjs";

const load = (name) => JSON.parse(readFileSync(new URL(`../../../evidence/2026-12-23/solana-devnet-${name}.json`, import.meta.url)));
const wait = load("held-wait"), allowed = load("held-allowed"), paid = load("held-payment"), deny = load("price-deny"), cheaper = load("price-payment");
const I = deny.record.intent;
const GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const T0 = Date.parse(DECISION_FORMAT_FROM) / 1000;
const RPC = "http://chain.test";
const other = "4NyK1AdJBNbgaJ9EsKz3J4rfeHsuYdjkTPg3JaNdLeFw";

let chain;
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });

/** One USDC transfer with a Memo, as getTransaction (jsonParsed) returns it. */
async function transfer({ from = I.from, to = I.to, amount = I.amount, memo = I.nonce, authority = from, err = null, time = T0 + 5000, inner = false, memoProgram = MEMO_PROGRAM }) {
  const [source, destination] = (await Promise.all([ata(from, I.asset, TOKEN_PROGRAM), ata(to, I.asset, TOKEN_PROGRAM)])).map(String);
  const accounts = [authority, source, destination];
  const ix = { programId: TOKEN_PROGRAM, parsed: { type: "transferChecked", info: { authority, source, destination, mint: I.asset, tokenAmount: { amount, decimals: 6 } } } };
  const balance = (accountIndex, owner, value) => ({ accountIndex, mint: I.asset, owner, uiTokenAmount: { amount: value, decimals: 6 } });
  const memos = memo === null ? [] : [{ programId: memoProgram, parsed: memo }];
  return {
    accounts, memo,
    tx: {
      slot: 500 + chain.txs.length, blockTime: time, version: 0,
      meta: { err, preTokenBalances: [balance(1, from, "9000000"), balance(2, to, "0")], postTokenBalances: [balance(1, from, "8990000"), balance(2, to, amount)], innerInstructions: inner ? [{ index: 2, instructions: [ix] }] : [] },
      transaction: { message: { accountKeys: accounts.map((pubkey) => ({ pubkey, signer: pubkey === authority })), instructions: [{ programId: other }, { programId: other }, inner ? { programId: other } : ix, ...memos] } },
    },
  };
}
async function add(o, signature = `sig${chain.txs.length}`) { chain.txs.push({ signature, ...(await transfer(o)) }); return signature; }

beforeEach(() => {
  chain = { txs: [], first: 0, firstTime: 0, tip: 9000, tipTime: T0 + 100000, genesis: GENESIS, hidden: new Set(), fail: new Set(), listsMemos: true, cursors: true };
  globalThis.fetch = async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (chain.fail.has(method)) return new Response(JSON.stringify({ error: { code: -32603, message: "down" } }));
    if (params[1]?.minContextSlot > (chain.nodeAt ?? chain.tip)) { chain.nodeAt += chain.catchUp ?? 0; return new Response(JSON.stringify({ error: { code: -32016, message: "Minimum context slot has not been reached" } })); }
    const answers = {
      getGenesisHash: () => chain.genesis,
      getSlot: () => chain.tip,
      getFirstAvailableBlock: () => chain.first,
      getBlocksWithLimit: () => [chain.first + 2],
      getBlockTime: () => (params[0] === chain.tip ? chain.tipTime : chain.firstTime),
      getTransaction: () => (chain.hidden.has(params[0]) ? null : chain.txs.find((t) => t.signature === params[0])?.tx ?? null),
      getSignaturesForAddress: () => {
        const all = chain.txs.filter((t) => t.accounts.includes(params[0])).reverse()
          .map((t) => ({ signature: t.signature, slot: t.tx.slot, blockTime: t.tx.blockTime, err: t.tx.meta?.err ?? null, memo: t.memo === null || !chain.listsMemos ? null : `[${Buffer.byteLength(t.memo)}] ${t.memo}` }));
        if (params[1].before && !chain.cursors) return [];
        const from = params[1].before ? all.findIndex((s) => s.signature === params[1].before) + 1 : 0;
        return all.slice(from, from + params[1].limit);
      },
    };
    return new Response(JSON.stringify({ result: answers[method]() }));
  };
});
const look = (doc = deny, o = {}) => checkDecisionOnLedger(doc, { rpc: RPC, ...o });

test("not observed: says which range was read and lists the similar payment without counting it", async () => {
  await add({ memo: "another-order" });
  const r = await look();
  assert.equal(r.status, "not_observed");
  assert.deepEqual([r.range.fromSlot, r.range.toSlot, r.range.neededBecause], [0, 9000, "format"]);
  assert.equal(r.range.toTime, new Date((T0 + 100000) * 1000).toISOString());
  assert.deepEqual(r.related.map((x) => [x.memo, x.differs]), [["another-order", ["nonce"]]]);
  assert.equal(r.relatedComplete, true);
});

test("observed: the payment with the same terms and the same Memo, also inside another program or by a delegate", async () => {
  for (const o of [{}, { inner: true }, { authority: other }]) {
    chain.txs = [];
    const sig = await add(o);
    const r = await look();
    assert.equal(r.status, "observed", JSON.stringify(o));
    assert.equal(r.payment.tx, sig);
  }
});

test("same Memo with another amount or another payee is related, never a match", async () => {
  await add({ amount: "5000" });
  await add({ to: other });
  const r = await look();
  assert.equal(r.status, "not_observed");
  assert.deepEqual(r.related.map((x) => x.differs), [["to"], ["amount"]]);
});

test("a Memo that only contains the reference is not the reference", async () => {
  await add({ memo: `${I.nonce}-b` });
  await add({ memo: `x ${I.nonce}` });
  assert.equal((await look()).status, "not_observed");
});

test("a transaction that failed moved no money: listed as failed, not as paid", async () => {
  const sig = await add({ err: { InstructionError: [0, "Custom"] } });
  const r = await look();
  assert.equal(r.status, "not_observed");
  assert.deepEqual(r.failed.map((f) => f.tx), [sig]);
});

test("someone else paying the same payee with that Memo is not the payer's payment", async () => {
  await add({ from: other });
  const r = await look();
  assert.equal(r.status, "not_observed");
  assert.equal(r.related.length, 0);
});

test("unknown when the node's history starts too late, unless `since` is inside it", async () => {
  chain.first = 400; chain.firstTime = T0 + 50000;
  const r = await look();
  assert.deepEqual([r.status, r.reason], ["unknown", "range_not_covered"]);
  const since = new Date((T0 + 60000) * 1000);
  const s = await look(deny, { since });
  assert.deepEqual([s.status, s.range.neededBecause, s.range.neededFrom], ["not_observed", "since", since.toISOString()]);
  chain.firstTime = null;
  assert.equal((await look(deny, { since })).reason, "range_not_covered");
});

test("a payment found is an answer even when the range is not covered", async () => {
  chain.first = 400; chain.firstTime = T0 + 50000;
  await add({ time: T0 + 60000 });
  assert.equal((await look()).status, "observed");
});

test("`since`: an earlier payment does not count, a future or invalid date gives no answer", async () => {
  await add({ time: T0 + 10 });
  assert.equal((await look(deny, { since: new Date((T0 + 60000) * 1000) })).status, "not_observed");
  assert.equal((await look(deny, { since: new Date((T0 + 200000) * 1000) })).reason, "range_not_covered");
  await assert.rejects(look(deny, { since: "yesterday" }), /not a date/);
});

test("unknown for the wrong network, an unreadable candidate, too much history or a node that fails", async () => {
  chain.genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
  assert.equal((await look()).reason, "wrong_network");
  chain.genesis = GENESIS;
  chain.hidden.add(await add({}));
  assert.equal((await look()).reason, "unreadable_transaction");
  chain.txs = [];
  const one = await transfer({ memo: null });
  for (let i = 0; i < 2500; i++) chain.txs.push({ signature: `many${i}`, ...one });
  assert.equal((await look(deny, { maxPages: 2 })).reason, "too_many_transactions");
  assert.equal((await look(deny, { maxPages: 3 })).status, "not_observed");
  chain.fail.add("getSignaturesForAddress");
  assert.equal((await look()).reason, "rpc_error");
});

test("failing to read the similar payments does not change the answer", async () => {
  await add({ memo: "another-order" });
  chain.fail.add("getTransaction");
  const r = await look();
  assert.deepEqual([r.status, r.relatedComplete], ["not_observed", false]);
});

test("a node behind the tip gets time to catch up, and is not an answer if it does not", { timeout: 20_000 }, async () => {
  await add({});
  Object.assign(chain, { nodeAt: 100, catchUp: 9000 });
  assert.equal((await look()).status, "observed");
  Object.assign(chain, { nodeAt: 100, catchUp: 0 });
  const r = await look();
  assert.deepEqual([r.status, r.reason], ["unknown", "rpc_error"]);
});

test("a history page that lost its place is not the end of the history", async () => {
  await add({});
  const newer = await transfer({ to: other, memo: null, time: T0 + 6000 });
  for (let i = 0; i < 1000; i++) chain.txs.push({ signature: `newer${i}`, ...newer });
  assert.equal((await look()).status, "observed");
  chain.cursors = false;
  const r = await look();
  assert.deepEqual([r.status, r.reason], ["unknown", "rpc_error"]);
  assert.match(r.detail, /lost its place/);
});

test("a transaction the node did not show in full is not a \"no\"", async () => {
  await add({});
  const { tx } = chain.txs[0], whole = structuredClone(tx);
  const cuts = {
    "no meta": (t) => { t.meta = null; },
    "inner instructions not recorded": (t) => { t.transaction.message.instructions[2] = { programId: other }; t.meta.innerInstructions = null; },
    "transfer not parsed": (t) => { t.transaction.message.instructions[2] = { programId: TOKEN_PROGRAM, data: "raw" }; },
    "Memo not parsed": (t) => { t.transaction.message.instructions[3] = { programId: MEMO_PROGRAM, data: "raw" }; },
  };
  for (const [name, cut] of Object.entries(cuts)) {
    chain.txs[0].tx = structuredClone(whole);
    cut(chain.txs[0].tx);
    const r = await look();
    assert.deepEqual([r.status, r.reason], ["unknown", "unreadable_transaction"], name);
  }
  // Without the balances, the token accounts of the payer and the payee still say whose they are.
  chain.txs[0].tx = structuredClone(whole);
  delete chain.txs[0].tx.meta.preTokenBalances; delete chain.txs[0].tx.meta.postTokenBalances;
  assert.equal((await look()).status, "observed");
});

test("the payment is found with the first Memo program and on a node that lists no Memos", async () => {
  const sig = await add({ memoProgram: MEMO_V1_PROGRAM });
  assert.equal((await look()).payment?.tx, sig);
  chain.listsMemos = false;
  assert.equal((await look()).payment?.tx, sig);
  // Listed without a Memo and not readable: it could be the payment.
  chain.hidden.add(sig);
  assert.equal((await look()).reason, "unreadable_transaction");
});

test("refuses a receipt that does not verify or does not carry its record", async () => {
  const altered = structuredClone(deny);
  altered.record.intent.amount = "1";
  await assert.rejects(look(altered), /does not verify/);
  const { record, ...hashOnly } = deny;
  await assert.rejects(look(hashOnly), /with its record/);
});

/** The same transfer as a payment receipt declares, on the in-memory chain. */
const settle = (doc, o = {}) => {
  const p = doc.record.payment;
  return add({ amount: p.amount, memo: p.x402.nonce, ...o }, p.tx);
};

test("compare: the same attempt has no difference, whether it was allowed or held first", async () => {
  await settle(paid);
  for (const d of [allowed, wait]) {
    const r = await compareReceipts(d, paid, { rpc: RPC });
    assert.deepEqual([r.relation, r.differs, r.tx.read, r.decision.ok], ["same_attempt", [], true, true]);
    assert.equal(r.attempts.decision, r.attempts.payment);
    assert.equal(r.rows.find((x) => x.field === "resource").chain, null);
  }
});

test("compare: same reference with another amount shows that one field", async () => {
  await settle(cheaper);
  const r = await compareReceipts(deny, cheaper, { rpc: RPC });
  assert.deepEqual([r.relation, r.outcome, r.differs], ["same_reference", "DENY", ["amount"]]);
  const row = r.rows.find((x) => x.field === "amount");
  assert.deepEqual([row.authorized, row.chain], ["10000", "5000"]);
});

test("compare: different references are unrelated", async () => {
  await settle(paid);
  assert.equal((await compareReceipts(deny, paid, { rpc: RPC })).relation, "unrelated");
});

test("compare: the paid side comes from the chain, not from an altered payment receipt", async () => {
  await settle(cheaper);
  const lying = structuredClone(cheaper);
  lying.record.payment.amount = deny.record.intent.amount;
  const r = await compareReceipts(deny, lying, { rpc: RPC });
  assert.equal(r.payment.ok, false);
  assert.deepEqual(r.differs, ["amount"]);
});

test("compare: without the transaction it says so and falls back to what the receipt states", async () => {
  const r = await compareReceipts(deny, cheaper, { rpc: RPC });
  assert.deepEqual([r.tx.read, r.payment.ok, r.differs], [false, false, ["amount"]]);
  await assert.rejects(compareReceipts(paid, deny), /first receipt must be a decision/);
  await assert.rejects(compareReceipts(deny, deny), /second receipt must be a payment/);
});

test("readTransfers: plain transfers take the mint and owners from the balances", async () => {
  const { tx } = await transfer({});
  tx.transaction.message.instructions[2].parsed = { type: "transfer", info: { ...tx.transaction.message.instructions[2].parsed.info, amount: "7", mint: undefined, tokenAmount: undefined } };
  assert.deepEqual(readTransfers(tx).transfers[0], { index: "2", from: I.from, authority: I.from, to: I.to, asset: I.asset, amount: "7" });
});
