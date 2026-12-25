// verify-svm-core.mjs - read-only check of a Nirium payment binding on Solana.
//
// The one verifier: the CLI (verify-svm-receipt.mjs), verifyReceipt() and the browser all run
// this file. It has no Node-only imports (no node:crypto, no Buffer, no fs), so it also runs in
// a browser: sha256 and ed25519 come from @noble/hashes and @noble/curves, base64 from atob/btoa.
//
// Format "nirium-payment-binding-v1" (fixed 26-nov-2026, the same format on every chain):
// {
//   "version": "nirium-payment-binding-v1",
//   "content_sha256": "<hex sha256 of canonical(record)>",
//   "record": {
//     "labels": ["selftest"],
//     "payment": {
//       "amount": "10000", "asset": "<mint>", "decimals": 6,
//       "from": "<payer wallet = transfer authority>", "to": "<payTo wallet>",
//       "tx": "<base58 tx signature>",
//       "locator": { "index": 2, "kind": "svm-top-level-ix", "txVersion": 0 },
//       "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
//       "x402": { "nonce": "<Memo text>", "resource": "https://...", "scheme": "exact" }
//     },
//     "purpose": { "note": "...", "ref": "..." }
//   },
//   "agent": { "alg": "ed25519-solana", "key": "<payer base58>",
//              "signature": "<base64>", "statement": "nirium-audit-v1:<content_sha256>" },
//   "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1"
// }
//
// A direct transfer (no x402: a wallet send, a backend paying a supplier, Solana Pay) has no
// `x402` block. It carries `"memo"` instead, the exact text of the transaction's top-level Memo,
// or null when the transaction has no Memo. One of the two is required, never both:
//       "memo": "order-42"            (direct, the tx has exactly one Memo with that text)
//       "memo": null                  (direct, the tx has no top-level Memo)
//
// A receipt may carry a second, post-quantum signature in `pq` (verify-svm-pq.mjs, devnet only for
// now). When present it is always checked, against the key the payer registered; requirePq also
// fails a receipt without one.
//
// canonical() = RFC 8785 (JCS), applied ONLY to `record`; values JCS cannot represent are refused.
// Optional fields inside `record` (payment.attempt, seller, response) are checked when present:
// docs/receipt-extensions-v1.md.
// --no-sig skips the `agent` block (for third-party txs we did not sign); the
// record hash and every on-chain check still run.
//
// Scope of this version: x402 scheme "exact" or a direct transfer, top-level TransferChecked only
// (a transfer that only exists as an inner/CPI instruction fails), single-key
// authority only (multisig authority fails), Circle USDC only.
// Not checked here: that no other binding claims the same (network, tx, index);
// that is the aggregator's job (node or registry).
//
// No keys, no writes: only getGenesisHash and getTransaction, plus getAccountInfo for a `pq` receipt.

import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { address, getAddressEncoder, getProgramDerivedAddress, isAddress, isSignature } from "@solana/kit";
import { PQ_REGISTRY, checkPqRegistration, verifyPqSignature } from "./verify-svm-pq.mjs";

export const VERSION = "nirium-payment-binding-v1";
export const STATEMENT_PREFIX = "nirium-audit-v1:";

export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
/** The first Memo program: some wallets still write with it, and a node lists its text like the other one's. */
export const MEMO_V1_PROGRAM = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";

// Same mints as DEFAULT_ASSETS in @x402/svm 2.32.0. No prototype: the name looked up comes from a
// receipt, and "constructor" is not a network.
export const NETWORKS = {
  __proto__: null,
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": {
    rpc: "https://api.mainnet-beta.solana.com",
    usdc: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  },
  "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1": {
    rpc: "https://api.devnet.solana.com",
    usdc: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
  },
};

// RFC 8785 (JCS) for the values a receipt holds: keys sorted by UTF-16 code units, no whitespace,
// numbers and strings as ECMAScript JSON.stringify writes them. Anything JCS cannot represent is
// refused instead of guessed (docs/receipt-extensions-v1.md, section 1): a non-finite number, a
// lone surrogate, undefined inside an array (or an array hole), a function, a symbol, a bigint,
// an object that is not a plain object. An object property whose value is undefined is left out,
// as JSON.stringify does.
const LONE_SURROGATE = /\p{Cs}/u;
const refuseCanonical = (why) => { throw new TypeError(`canonical: ${why}`); };
export function canonicalize(v) {
  if (v === null) return "null";
  switch (typeof v) {
    case "boolean": return v ? "true" : "false";
    case "number": return Number.isFinite(v) ? JSON.stringify(v) : refuseCanonical(`${v} is not a finite number`);
    case "string": return LONE_SURROGATE.test(v) ? refuseCanonical("string has a lone surrogate") : JSON.stringify(v);
    case "object": break;
    default: return refuseCanonical(`a ${typeof v} cannot be in JSON`);
  }
  if (Array.isArray(v)) {
    const out = [];
    for (let i = 0; i < v.length; i++) {
      if (v[i] === undefined) refuseCanonical(`array item ${i} is undefined`);
      out.push(canonicalize(v[i]));
    }
    return "[" + out.join(",") + "]";
  }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) refuseCanonical("only plain objects and arrays");
  return "{" + Object.keys(v).sort()
    .filter((k) => v[k] !== undefined)
    .map((k) => (LONE_SURROGATE.test(k) ? refuseCanonical("key has a lone surrogate") : JSON.stringify(k) + ":" + canonicalize(v[k])))
    .join(",") + "}";
}

export function contentSha256(record) {
  return bytesToHex(sha256(utf8ToBytes(canonicalize(record))));
}

export const sha256Hex = (bytes) => bytesToHex(sha256(bytes));

/**
 * JSON.parse for a receipt somebody else wrote. JSON.parse keeps the last of two equal keys and turns a
 * number it cannot hold into Infinity, so a person reading the file would see something other than what
 * was signed. I-JSON (RFC 7493), which JCS builds on, forbids both: they throw an Error here, while a
 * text that is not JSON throws JSON.parse's own SyntaxError.
 */
export function parseReceiptJson(text) {
  const value = JSON.parse(text);
  const open = []; // the keys seen in each open object, null for an open array
  let expectKey = false;
  for (const [t] of String(text).matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"?|-?\d[\d.eE+-]*|[{}[\],:]/g)) {
    if (t === "{") { open.push(new Set()); expectKey = true; }
    else if (t === "[") { open.push(null); expectKey = false; }
    else if (t === "}" || t === "]") { open.pop(); expectKey = false; }
    else if (t === ",") expectKey = !!open.at(-1);
    else if (t === ":") expectKey = false;
    else if (t[0] === '"') {
      if (!expectKey) continue;
      const key = JSON.parse(t), keys = open.at(-1);
      if (keys.has(key)) throw new Error(`the key ${JSON.stringify(key)} appears twice in the same object`);
      keys.add(key);
    } else if (!Number.isFinite(Number(t))) throw new Error(`the number ${t.slice(0, 40)} is too big to be read`);
  }
  return value;
}

// ---- Receipt extensions (docs/receipt-extensions-v1.md) ----------------------------------------
// Optional fields inside `record`, the same on every chain. Each one present is checked; a
// malformed one makes the receipt INVALID. None changes the version string.

const HEX64_RE = /^[0-9a-f]{64}$/;
const isStr = (v) => typeof v === "string" && v.length > 0;
// One way to write each value: "010000" or [10000] would show one thing and compare as another.
const isAmount = (v) => typeof v === "string" && /^(0|[1-9]\d*)$/.test(v);
const isIndex = (v) => Number.isSafeInteger(v) && v >= 0;
const isWallet = (v) => typeof v === "string" && isAddress(v);
const isTxId = (v) => { try { return typeof v === "string" && isSignature(v); } catch { return false; } };

// §2. One id for one payment attempt, shared by the decision receipt and the payment receipt.
export const ATTEMPT_FIELDS = Object.freeze(["amount", "asset", "from", "network", "nonce", "resource", "to"]);
export function attemptOf(fields) {
  const picked = {};
  for (const k of ATTEMPT_FIELDS) {
    if (!isStr(fields?.[k])) throw new TypeError(`attempt: ${k} must be a non-empty string`);
    picked[k] = fields[k];
  }
  return contentSha256(picked);
}
/** attempt of a payment receipt's record.payment (x402 with a resource only), else undefined. */
export function paymentAttemptOf(p) {
  if (!p?.x402 || !isStr(p.x402.resource)) return undefined;
  return attemptOf({ amount: p.amount, asset: p.asset, from: p.from, network: p.network, nonce: p.x402.nonce, resource: p.x402.resource, to: p.to });
}

// §3. Refusal codes for a decision receipt: closed list, each with its outcome and evidence class.
export const DECISION_CODES = Object.freeze({
  __proto__: null,
  ASSET_NOT_ALLOWED: Object.freeze({ outcomes: ["DENY"], evidence: "policy" }),
  PAYTO_NOT_ALLOWED: Object.freeze({ outcomes: ["DENY"], evidence: "policy" }),
  PAYTO_MISMATCH: Object.freeze({ outcomes: ["DENY"], evidence: "external" }),
  FEE_PAYER_NOT_ALLOWED: Object.freeze({ outcomes: ["DENY"], evidence: "policy" }),
  AMOUNT_OVER_LIMIT: Object.freeze({ outcomes: ["DENY"], evidence: "intent" }),
  NEEDS_APPROVAL: Object.freeze({ outcomes: ["WAIT"], evidence: "intent" }),
  OTHER: Object.freeze({ outcomes: ["DENY", "WAIT"], evidence: "policy" }),
});
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const HOST_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const onlyKeys = (o, allowed) => Object.keys(o).every((k) => allowed.includes(k));
const isPlain = (o) => o !== null && typeof o === "object" && !Array.isArray(o);

/** Why a decision's code/evidence pair is malformed, or null when it is fine. Used by producer and verifier. */
export function decisionCodeProblem(outcome, code, evidence) {
  if (code === undefined) return evidence === undefined ? null : "decision.evidence without decision.code";
  const spec = typeof code === "string" ? DECISION_CODES[code] : undefined;
  if (!spec) return `unknown decision.code ${JSON.stringify(code)}`;
  if (!spec.outcomes.includes(outcome)) return `decision.code ${code} does not go with outcome ${outcome}`;
  if (code !== "PAYTO_MISMATCH") return evidence === undefined ? null : `decision.evidence only goes with PAYTO_MISMATCH, not ${code}`;
  if (!isPlain(evidence)) return "PAYTO_MISMATCH needs decision.evidence";
  if (!onlyKeys(evidence, ["check", "fetchedAt", "host", "source"])) return "decision.evidence has unknown fields";
  if (evidence.check !== "x402payto1") return `decision.evidence.check must be x402payto1, got ${JSON.stringify(evidence.check)}`;
  if (!ISO_UTC_RE.test(String(evidence.fetchedAt)) || Number.isNaN(Date.parse(evidence.fetchedAt))) return "decision.evidence.fetchedAt must be an ISO-8601 UTC time";
  if (!HOST_RE.test(String(evidence.host))) return "decision.evidence.host must be a lowercase host name";
  if (evidence.source !== "dns" && evidence.source !== "site") return "decision.evidence.source must be dns or site";
  return null;
}

/** Why a decision's record.intent cannot be read as one payment, or null when it can. */
export function intentProblem(i) {
  if (!isPlain(i)) return "record.intent is missing";
  if (!isAmount(i.amount)) return "intent.amount must be a decimal string of base units";
  for (const k of ["asset", "from", "to"]) if (!isWallet(i[k])) return `intent.${k} must be a Solana address`;
  for (const k of ["nonce", "resource"]) if (typeof i[k] !== "string") return `intent.${k} must be text`;
  if (i.asset === NETWORKS[i.network]?.usdc ? i.decimals !== 6 : !isIndex(i.decimals) || i.decimals > 255) return "intent.decimals are not the ones of intent.asset";
  return null;
}

/** Checks of the extensions a decision record may carry (§2, §3). */
export function decisionExtensionChecks(record) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok: !!ok, detail });
  const i = record?.intent ?? {};
  if (i.attempt !== undefined) {
    let want = null;
    try { want = attemptOf(i); } catch (e) { add("intent.attempt == attempt(intent)", false, e.message); }
    if (want !== null) add("intent.attempt == attempt(intent)", i.attempt === want, `record=${i.attempt} computed=${want}`);
  }
  const d = record?.decision ?? {};
  if (d.code !== undefined || d.evidence !== undefined) {
    const problem = decisionCodeProblem(d.outcome, d.code, d.evidence);
    add(`decision.code ${d.code ?? "(none)"} is known and matches outcome ${d.outcome}`, problem === null, problem ?? "");
  }
  return checks;
}

function base64UrlToText(s) {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("not base64url");
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/**
 * The signed payload of an x402 Offer and Receipt receipt ({ format, payload?, signature }), or an
 * Error. Only reads it: the seller's signature and key are NOT checked here (that is @x402/extensions).
 */
export function sellerReceiptPayload(receipt) {
  if (!isPlain(receipt)) return new Error("seller receipt is not an object");
  if (receipt.format === "eip712") return isPlain(receipt.payload) ? receipt.payload : new Error("eip712 receipt has no payload object");
  if (receipt.format === "jws") {
    const parts = typeof receipt.signature === "string" ? receipt.signature.split(".") : [];
    if (parts.length !== 3) return new Error("jws receipt signature is not a compact JWS");
    if (receipt.payload !== undefined) return new Error("jws receipt must not carry a separate payload");
    try {
      const payload = JSON.parse(base64UrlToText(parts[1]));
      return isPlain(payload) ? payload : new Error("jws payload is not an object");
    } catch (e) { return new Error(`jws payload unreadable (${e.message})`); }
  }
  return new Error(`seller receipt format must be jws or eip712, got ${JSON.stringify(receipt.format)}`);
}

/** What a seller's receipt says that contradicts this payment, as a list of strings (empty = consistent). */
export function sellerReceiptConflicts(payload, p) {
  const out = [];
  if (payload.version !== 1) out.push(`payload.version ${JSON.stringify(payload.version)} is not 1`);
  if (payload.network !== p.network) out.push(`payload.network ${payload.network} != payment.network ${p.network}`);
  if (payload.payer !== p.from) out.push(`payload.payer ${payload.payer} != payment.from ${p.from}`);
  if (isStr(p.x402?.resource) && payload.resourceUrl !== p.x402.resource) out.push(`payload.resourceUrl ${payload.resourceUrl} != x402.resource ${p.x402.resource}`);
  if (isStr(payload.transaction) && payload.transaction !== p.tx) out.push(`payload.transaction ${payload.transaction} != payment.tx ${p.tx}`);
  return out;
}

const bodyBytes = (b) => (typeof b === "string" ? utf8ToBytes(b) : b instanceof ArrayBuffer ? new Uint8Array(b) : b);

/**
 * Checks of the extensions a payment record may carry (§2, §4, §6).
 * @param {object} record
 * @param {object} [o] { sellerReceipt: the seller's receipt object, responseBody: bytes or string }
 */
export function paymentExtensionChecks(record, { sellerReceipt, responseBody } = {}) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok: !!ok, detail });
  const p = record?.payment ?? {};
  if (p.attempt !== undefined) {
    let want;
    try { want = paymentAttemptOf(p); } catch (e) { want = e; }
    if (want === undefined) add("payment.attempt == attempt(payment)", false, "attempt needs an x402 receipt with x402.resource");
    else if (want instanceof Error) add("payment.attempt == attempt(payment)", false, want.message);
    else add("payment.attempt == attempt(payment)", p.attempt === want, `record=${p.attempt} computed=${want}`);
  }

  const s = record?.seller;
  if (s !== undefined) {
    const shapeOk = isPlain(s) && onlyKeys(s, ["format", "sha256"]) && (s.format === "jws" || s.format === "eip712") && HEX64_RE.test(String(s.sha256));
    add("seller is { format: jws|eip712, sha256: 64 hex }", shapeOk, JSON.stringify(s));
    add("seller goes with an x402 payment", p.x402 !== undefined);
    if (shapeOk && sellerReceipt === undefined) {
      add("seller receipt digest (NOT checked: the seller's receipt was not provided)", true, "present, not checked");
    } else if (shapeOk) {
      let digest = null;
      try { digest = contentSha256(sellerReceipt); } catch (e) { add("sha256(canonical(seller receipt)) == seller.sha256", false, e.message); }
      if (digest !== null) add("sha256(canonical(seller receipt)) == seller.sha256", digest === s.sha256, `computed=${digest}`);
      add("seller receipt format == seller.format", sellerReceipt?.format === s.format, `receipt=${sellerReceipt?.format}`);
      const payload = sellerReceiptPayload(sellerReceipt);
      if (payload instanceof Error) add("seller receipt payload readable", false, payload.message);
      else {
        const conflicts = sellerReceiptConflicts(payload, p);
        add("seller receipt payload matches this payment (seller signature NOT checked)", conflicts.length === 0, conflicts.join("; "));
      }
    }
  }

  const r = record?.response;
  if (r !== undefined) {
    const shapeOk = isPlain(r) && onlyKeys(r, ["sha256"]) && HEX64_RE.test(String(r.sha256));
    add("response is { sha256: 64 hex }", shapeOk, JSON.stringify(r));
    if (shapeOk && responseBody === undefined) add("response body hash (NOT checked: the body was not provided)", true, "present, not checked");
    else if (shapeOk) {
      const b = bodyBytes(responseBody);
      const ok = b instanceof Uint8Array;
      add("sha256(response body) == response.sha256", ok && sha256Hex(b) === r.sha256, ok ? `computed=${sha256Hex(b)}` : "body must be bytes or a string");
    }
  }
  return checks;
}

// Standard base64 (with or without padding), the encoding receipts use for agent.signature.
// atob and btoa exist in browsers and in Node 16+.
export function base64ToBytes(s) {
  const bin = atob(String(s));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export async function ata(owner, mint, tokenProgram) {
  const enc = getAddressEncoder();
  const [pda] = await getProgramDerivedAddress({
    programAddress: address(ATA_PROGRAM),
    seeds: [enc.encode(address(owner)), enc.encode(address(tokenProgram)), enc.encode(address(mint))],
  });
  return pda;
}

// Raw ed25519 over the UTF-8 bytes of `message`, no prefix. zip215: false is the strict
// RFC 8032 rule (canonical encodings only), the same rule node:crypto applied before.
// The signature text must be canonical base64 (padded, nothing after the padding, no
// whitespace), so one signature has exactly one valid spelling in a receipt.
export function ed25519Valid(keyBase58, message, signatureBase64) {
  const raw = getAddressEncoder().encode(address(keyBase58));
  let sig;
  try { sig = base64ToBytes(signatureBase64); } catch { return false; }
  if (bytesToBase64(sig) !== signatureBase64) return false;
  if (raw.length !== 32 || sig.length !== 64) return false;
  return ed25519.verify(sig, utf8ToBytes(message), raw, { zip215: false });
}

export async function rpcCall(url, method, params) {
  let res;
  // Public RPCs rate-limit (HTTP 429). Retry a few times so a transport problem
  // is not reported as an invalid binding; if it persists, the detail says "RPC error".
  for (let attempt = 0; attempt < 4; attempt++) {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (res.status !== 429 && res.status < 500) break;
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
  if (!res.ok) throw new Error(`${method}: RPC error HTTP ${res.status} (transport, not a verdict on the binding)`);
  const body = await res.json();
  if (body.error) {
    const err = new Error(`${method}: ${body.error.message} (code ${body.error.code})`);
    err.rpc = body.error;
    throw err;
  }
  return body.result;
}

export const getTx = (url, sig, commitment) => rpcCall(url, "getTransaction", [sig, {
  commitment, maxSupportedTransactionVersion: 1, encoding: "jsonParsed",
}]);

// Throws when the document lacks what any check needs; returns the parts the checks use.
function parseBinding(doc) {
  const p = doc?.record?.payment;
  if (!p) throw new Error("missing record.payment");
  for (const k of ["amount", "asset", "from", "to", "tx", "network"]) {
    if (p[k] === undefined || p[k] === null || p[k] === "") throw new Error(`missing record.payment.${k}`);
  }
  for (const k of ["asset", "from", "to"]) if (!isWallet(p[k])) throw new Error(`record.payment.${k} must be a Solana address`);
  if (!isTxId(p.tx)) throw new Error("record.payment.tx must be a transaction signature");
  if (!p.locator || !isIndex(p.locator.index)) throw new Error("missing or non-integer record.payment.locator.index");
  // x402 receipt: the Memo is the x402 nonce. Direct receipt: `memo` states the Memo (or null).
  const isX402 = p.x402 !== undefined;
  if (isX402) {
    if (typeof p.x402?.nonce !== "string") throw new Error("missing record.payment.x402.nonce");
    if (p.x402.resource !== undefined && typeof p.x402.resource !== "string") throw new Error("record.payment.x402.resource must be text");
    if (Object.hasOwn(p, "memo")) throw new Error("record.payment has both x402 and memo; an x402 receipt keeps its Memo in x402.nonce");
  } else if (!Object.hasOwn(p, "memo") || (p.memo !== null && typeof p.memo !== "string")) {
    throw new Error("missing record.payment.x402 (x402 payment) or record.payment.memo (direct transfer: the Memo text, or null when the tx has no Memo)");
  }
  if (!isAmount(p.amount)) throw new Error("record.payment.amount must be a decimal string of base units");
  const net = typeof p.network === "string" ? NETWORKS[p.network] : undefined;
  if (!net) throw new Error(`unsupported network ${p.network}`);
  return { p, net, isX402 };
}

// Document-level consistency (no chain).
function documentChecks(doc, { p, net, isX402 }, add) {
  add("version == nirium-payment-binding-v1", doc.version === VERSION, `version=${doc.version}`);
  add("network == record.payment.network", doc.network === p.network, `doc=${doc.network} payment=${p.network}`);
  add("locator.kind == svm-top-level-ix", p.locator.kind === "svm-top-level-ix", `kind=${p.locator.kind}`);
  if (isX402) add("x402.scheme == exact", p.x402.scheme === "exact", `scheme=${p.x402.scheme}`);
  let computed;
  try { computed = contentSha256(doc.record); } catch (e) { computed = `(${e.message})`; }
  add("content_sha256 == sha256(canonical(record))", doc.content_sha256 === computed,
    `doc=${doc.content_sha256} computed=${computed}`);
  add("asset is Circle USDC for this network", p.asset === net.usdc, `asset=${p.asset} expected=${net.usdc}`);
  add("decimals == 6", p.decimals === 6, `decimals=${p.decimals}`);
}

// Payer's signature.
function agentChecks(doc, p, requireSig, add) {
  if (!requireSig) {
    add("agent signature (skipped: --no-sig)", true, "NOT checked");
  } else if (!doc.agent?.signature || !doc.agent?.key || !doc.agent?.statement) {
    add("agent block present", false, "agent.key, agent.statement and agent.signature are required");
  } else {
    const a = doc.agent;
    add("agent.alg == ed25519-solana", a.alg === "ed25519-solana", `alg=${a.alg}`);
    add("agent.statement == nirium-audit-v1:<content_sha256>", a.statement === STATEMENT_PREFIX + doc.content_sha256,
      `statement=${a.statement}`);
    add("agent.key == payment.from (payer signs)", a.key === p.from, `key=${a.key}`);
    let valid = false;
    try { valid = ed25519Valid(a.key, a.statement, a.signature); } catch {}
    add("ed25519 signature by agent.key over agent.statement", valid);
  }
}

/**
 * The offline part of verifyBinding: format, canonical form, hash, payer signature, the `pq`
 * signature itself and the receipt extensions. Nothing on-chain is read, so the result says only
 * that the document is well-formed and signed; `scope: "document"` says so. The conformance
 * vectors (vectors/) run this.
 * @param {object} doc
 * @param {object} [o] { requireSig = true, sellerReceipt, responseBody }
 */
export function verifyBindingDocument(doc, { requireSig = true, sellerReceipt, responseBody } = {}) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok: !!ok, detail });
  let parsed;
  try { parsed = parseBinding(doc); } catch (e) {
    add("document is well-formed", false, e.message);
    return { ok: false, scope: "document", checks };
  }
  documentChecks(doc, parsed, add);
  agentChecks(doc, parsed.p, requireSig, add);
  if (doc.pq !== undefined) {
    const sig = verifyPqSignature(doc.pq, doc.content_sha256);
    add("pq: ML-DSA-44 signature over nirium-audit-v1:<content_sha256>", sig.ok, sig.error ?? "");
  }
  if (doc.slh !== undefined) add("no slh field (not part of this format on Solana)", false, "slh present");
  for (const c of paymentExtensionChecks(doc.record, { sellerReceipt, responseBody })) checks.push(c);
  return { ok: checks.every((c) => c.ok), scope: "document", checks };
}

/**
 * Full check of a payment receipt: the document (verifyBindingDocument) and the transaction on chain.
 * A check that failed only because the chain could not be read in full also carries `unknown`: "rpc" (the
 * node did not answer), "pending" (not finalized yet), "missing" (this node does not have the transaction
 * and does not keep the whole history) or "partial" (it left part of the transaction out). `ok` is false
 * all the same; when every failed check has it, nothing says that the receipt is wrong.
 * @param {object} [o] { requireSig = true, requirePq = false, rpc, txOverride, sellerReceipt, responseBody }
 */
export async function verifyBinding(doc, { requireSig = true, requirePq = false, rpc, txOverride, sellerReceipt, responseBody } = {}) {
  const checks = [];
  const add = (name, ok, detail = "", unknown = null) => checks.push({ name, ok: !!ok, detail, ...(!ok && unknown ? { unknown } : {}) });

  const parsed = parseBinding(doc);
  const { p, net, isX402 } = parsed;
  const rpcUrl = rpc || net.rpc;
  documentChecks(doc, parsed, add);

  // Chain: right cluster.
  const genesis = await rpcCall(rpcUrl, "getGenesisHash", []);
  add("network == solana:<RPC genesis hash[0..32]>", p.network === `solana:${genesis.slice(0, 32)}`, `rpc genesis=${genesis}`);

  // Chain: the transaction.
  let tx = txOverride ?? null;
  if (!tx) {
    try {
      tx = await getTx(rpcUrl, p.tx, "finalized");
      if (!tx) {
        const conf = await getTx(rpcUrl, p.tx, "confirmed");
        // Only a node that keeps the chain from its first block can say that a transaction is not there.
        const whole = !conf && (await rpcCall(rpcUrl, "getFirstAvailableBlock", [])) === 0;
        add("tx found and finalized", false, conf ? "PENDING: confirmed but not finalized yet, retry later" : whole ? "not found on this network" : "not found by this node, which does not keep the whole history",
          conf ? "pending" : whole ? null : "missing");
      }
    } catch (e) {
      add("tx found and finalized", false, e.message, "rpc");
      tx = null;
    }
  }

  if (tx) {
    add("tx found and finalized", true, `slot=${tx.slot} blockTime=${tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : "n/a"}`);
    add("tx meta.err == null", tx.meta && tx.meta.err === null, `err=${JSON.stringify(tx.meta?.err)}`, tx.meta?.err === undefined && "partial");
    const ver = tx.version === undefined ? "legacy" : tx.version;
    if (p.locator.txVersion !== undefined) {
      add("locator.txVersion == tx version", p.locator.txVersion === ver, `record=${p.locator.txVersion} tx=${ver}`);
    }

    const msg = tx.transaction.message;
    const ixs = msg.instructions;
    const idx = p.locator.index;
    const ix = ixs[idx];
    if (!ix) {
      add(`top-level ix ${idx} exists`, false, `tx has ${ixs.length} top-level instructions`);
    } else {
      const progOk = ix.programId === TOKEN_PROGRAM || ix.programId === TOKEN_2022_PROGRAM;
      add(`ix ${idx} program is Token or Token-2022`, progOk, `program=${ix.programId}`);
      const isTc = ix.parsed?.type === "transferChecked";
      add(`ix ${idx} is transferChecked`, progOk && isTc, `type=${ix.parsed?.type ?? "unparsed"}`, progOk && !ix.parsed && "partial");
      if (progOk && isTc) {
        const info = ix.parsed.info;
        add("transfer.mint == payment.asset", info.mint === p.asset, `ix=${info.mint}`);
        add("transfer.amount == payment.amount", info.tokenAmount?.amount === p.amount, `ix=${info.tokenAmount?.amount} record=${p.amount}`);
        add("transfer.decimals == payment.decimals", info.tokenAmount?.decimals === p.decimals, `ix=${info.tokenAmount?.decimals}`);
        add("single-key authority (no multisig)", !!info.authority && !info.multisigAuthority, info.multisigAuthority ? `multisig=${info.multisigAuthority}` : "");
        add("transfer.authority == payment.from", info.authority === p.from, `ix=${info.authority}`);
        const signer = msg.accountKeys.find((k) => k.pubkey === info.authority)?.signer === true;
        add("authority signed the tx", signer);
        const expectedDest = await ata(p.to, p.asset, ix.programId);
        add("transfer.destination == ATA(payment.to, asset, program)", info.destination === expectedDest,
          `ix=${info.destination} expected=${expectedDest}`);
        // Defense in depth: the destination balance moved by exactly `amount`.
        const keyIdx = msg.accountKeys.findIndex((k) => k.pubkey === info.destination);
        const pre = tx.meta?.preTokenBalances?.find((b) => b.accountIndex === keyIdx && b.mint === info.mint);
        const post = tx.meta?.postTokenBalances?.find((b) => b.accountIndex === keyIdx && b.mint === info.mint);
        const delta = post ? BigInt(post.uiTokenAmount.amount) - BigInt(pre?.uiTokenAmount.amount ?? "0") : null;
        add("destination balance delta == payment.amount", delta !== null && delta === BigInt(p.amount),
          `delta=${delta}`, !(tx.meta?.preTokenBalances && tx.meta.postTokenBalances) && "partial");
      }
    }

    const memos = ixs.filter((i) => i.programId === MEMO_PROGRAM);
    const memoText = (i) => (typeof i.parsed === "string" ? i.parsed : null);
    const memoUnread = memos.length === 1 && memoText(memos[0]) === null && "partial";
    if (isX402) {
      add("exactly one top-level Memo ix", memos.length === 1, `found ${memos.length}`);
      add("Memo text == x402.nonce", memos.length === 1 && memoText(memos[0]) === p.x402.nonce,
        `memo=${JSON.stringify(memos.map(memoText))} record=${JSON.stringify(p.x402.nonce)}`, memoUnread);
    } else if (p.memo === null) {
      add("no top-level Memo ix (payment.memo is null)", memos.length === 0,
        `found ${memos.length}: ${JSON.stringify(memos.map(memoText))}`);
    } else {
      add("exactly one top-level Memo ix", memos.length === 1, `found ${memos.length}`);
      add("Memo text == payment.memo", memos.length === 1 && memoText(memos[0]) === p.memo,
        `memo=${JSON.stringify(memos.map(memoText))} record=${JSON.stringify(p.memo)}`, memoUnread);
    }
  }

  agentChecks(doc, p, requireSig, add);

  // Post-quantum signature: always evaluated; a receipt without one fails only with requirePq.
  const sig = verifyPqSignature(doc.pq, doc.content_sha256);
  if (doc.pq === undefined) {
    if (requirePq) add("pq: receipt carries a post-quantum signature", false, "no `pq` block and it was required");
  } else {
    add("pq: ML-DSA-44 signature over nirium-audit-v1:<content_sha256>", sig.ok, sig.error ?? "");
    const name = "pq: key registered by payment.from before the payment";
    if (!PQ_REGISTRY[p.network]) add(name, false, `no Know Your Quantum registry on ${p.network} yet`);
    else if (!tx) add(name, false, "NOT checked: the payment was not found", "missing");
    else if (sig.ok) {
      try {
        const r = await checkPqRegistration((m, params) => rpcCall(rpcUrl, m, params), p.network, p.from, doc.pq.key, tx.slot);
        add(name, r.status === "registered-before",
          `${r.status} record=${r.record}${r.slot !== undefined ? ` slot=${r.slot} payment slot=${tx.slot}` : ""}${r.error ? ` (${r.error})` : ""}`);
      } catch (e) { add(name, false, e.message, "rpc"); }
    }
  }
  // Nirium's Stellar receipts may carry a third signature, `slh`. This verifier does not check it,
  // so it must not pass next to a VALID result.
  if (doc.slh !== undefined) add("no slh field (not part of this format on Solana)", false, "slh present");

  for (const c of paymentExtensionChecks(doc.record, { sellerReceipt, responseBody })) checks.push(c);
  return { ok: checks.every((c) => c.ok), checks };
}
