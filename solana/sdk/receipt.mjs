// bindReceipt(): builds a "nirium-payment-binding-v1" receipt for a settled payment on Solana,
// bound to the top-level TransferChecked (by index) and its Memo, and signs it as the payer when
// a signer is given. Format: docs/payment-binding-v1.md.
//   mode "x402" (default): an x402 `exact` payment; the Memo is the x402 nonce.
//   mode "direct": any other USDC transfer (a wallet send, a backend paying a supplier,
//                  Solana Pay); the receipt states the Memo text, or null when there is none.
//
// The receipt adds what the chain does not keep: who declared the payment and what it was for
// (`purpose`). It does not prove delivery.

import {
  canonicalize, contentSha256, verifyBinding, verifyBindingDocument, bytesToBase64, sha256Hex, VERSION, STATEMENT_PREFIX,
  paymentAttemptOf, sellerReceiptPayload, sellerReceiptConflicts,
} from "../verify-svm-core.mjs";
import { PQ_REGISTRY } from "../verify-svm-pq.mjs";
import { getNetwork, rpcCall } from "./networks.mjs";
import { attestPq } from "./pq.mjs";

const TOKEN = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
const MEMO = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

/**
 * @param {object} o
 * @param {string} o.tx        settled tx signature (PAYMENT-RESPONSE `transaction`)
 * @param {string} o.network   CAIP-2 (devnet or mainnet)
 * @param {string} o.ref       order reference (purpose.ref); normally equal to the on-chain Memo
 * @param {"x402"|"direct"} [o.mode] default "x402"; "direct" for a transfer that was not an x402 payment
 * @param {string} [o.resource] the paid URL (x402 only)
 * @param {string} [o.note]    short, no personal data
 * @param {string[]} [o.labels] e.g. ["selftest"]; default []
 * @param {object} [o.signer]  the payer as a @solana/kit MessagePartialSigner ({ address, signMessages }),
 *                             e.g. a KeyPairSigner; omit for an unsigned receipt
 * @param {object} [o.pqSigner] pqKeygen() keys already registered by the payer (registerPqKey): adds the
 *                             ML-DSA-44 `pq` signature next to the payer's. Needs `signer`. Devnet only.
 * @param {string} [o.to]      payTo wallet, if the destination owner cannot be read from token balances
 * @param {number} [o.index]   top-level instruction index, when the tx has more than one TransferChecked
 * @param {string} [o.rpcUrl]
 * @param {number} [o.waitMs]  how long to wait for finality, default 90000
 * @param {object} [o.sellerReceipt] the seller's signed receipt (x402 Offer and Receipt extension; sellerReceiptOf()
 *                             reads it from the response). Bound as `record.seller` = its format and digest. x402 only.
 * @param {Uint8Array|ArrayBuffer|string} [o.responseBody] the body the paid request returned (after content
 *                             decoding). Bound as `record.response.sha256`.
 *
 * An x402 receipt with `resource` also gets `payment.attempt`, the id its decision receipt carries.
 * Extensions: docs/receipt-extensions-v1.md.
 */
export async function bindReceipt(o) {
  const net = getNetwork(o.network);
  if (typeof o.ref !== "string" || !o.ref.trim()) throw new Error("bindReceipt: ref (purpose.ref) is required");
  const mode = o.mode ?? "x402";
  if (mode !== "x402" && mode !== "direct") throw new Error(`bindReceipt: mode must be "x402" or "direct", got ${JSON.stringify(o.mode)}`);
  if (mode === "direct" && o.resource !== undefined) throw new Error("bindReceipt: resource applies to x402 receipts only");
  if (o.pqSigner && !o.signer) throw new Error("bindReceipt: pqSigner adds a second signature; signer is required too");
  if (o.pqSigner && !PQ_REGISTRY[o.network]) throw new Error(`bindReceipt: pqSigner: no Know Your Quantum registry on ${o.network} yet`);
  if (o.sellerReceipt !== undefined && mode !== "x402") throw new Error("bindReceipt: sellerReceipt applies to x402 receipts only");
  if (o.sellerReceipt !== undefined) {
    const payload = sellerReceiptPayload(o.sellerReceipt);
    if (payload instanceof Error) throw new Error(`bindReceipt: sellerReceipt: ${payload.message}`);
  }
  let response;
  if (o.responseBody !== undefined) {
    const b = typeof o.responseBody === "string" ? new TextEncoder().encode(o.responseBody)
      : o.responseBody instanceof ArrayBuffer ? new Uint8Array(o.responseBody) : o.responseBody;
    if (!(b instanceof Uint8Array)) throw new Error("bindReceipt: responseBody must be a Uint8Array, an ArrayBuffer or a string");
    response = { sha256: sha256Hex(b) };
  }
  const rpc = o.rpcUrl ?? net.rpc;

  let tx = null;
  const deadline = Date.now() + (o.waitMs ?? 90_000);
  for (;;) {
    tx = await rpcCall(rpc, "getTransaction", [o.tx, { commitment: "finalized", maxSupportedTransactionVersion: 1, encoding: "jsonParsed" }]);
    if (tx || Date.now() > deadline) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
  if (!tx) throw new Error(`tx ${o.tx} not finalized on ${o.network} in time`);
  if (tx.meta?.err !== null) throw new Error(`tx failed on chain: ${JSON.stringify(tx.meta?.err)}`);

  const ixs = tx.transaction.message.instructions;
  const isTc = (i) => TOKEN.includes(i.programId) && i.parsed?.type === "transferChecked";
  let index = o.index;
  if (index === undefined) {
    const found = ixs.flatMap((i, n) => (isTc(i) ? [n] : []));
    if (found.length !== 1) throw new Error(`expected exactly one top-level TransferChecked, found ${found.length}; pass index`);
    index = found[0];
  } else if (!ixs[index] || !isTc(ixs[index])) throw new Error(`top-level instruction ${index} is not a TransferChecked`);
  const info = ixs[index].parsed.info;
  if (!info.authority || info.multisigAuthority) throw new Error("multisig authority is not supported");
  const memos = ixs.filter((i) => i.programId === MEMO);
  if (mode === "x402" && memos.length !== 1) throw new Error(`expected exactly one top-level Memo, found ${memos.length}`);
  if (memos.length > 1) throw new Error(`expected at most one top-level Memo, found ${memos.length}`);
  if (memos.length === 1 && typeof memos[0].parsed !== "string") throw new Error("the top-level Memo is not readable text");

  const keys = tx.transaction.message.accountKeys;
  const destIdx = keys.findIndex((k) => k.pubkey === info.destination);
  const destOwner = tx.meta.postTokenBalances?.find((b) => b.accountIndex === destIdx)?.owner;
  const to = o.to ?? destOwner;
  if (!to) throw new Error("could not determine the payTo wallet; pass `to`");
  if (destOwner && to !== destOwner) throw new Error(`to ${to} is not the owner of the destination token account (${destOwner})`);

  // x402: the Memo is the x402 nonce. Direct: the receipt states the Memo text, or null.
  let how;
  if (mode === "x402") {
    const x402 = { nonce: memos[0].parsed, scheme: "exact" };
    if (o.resource) x402.resource = o.resource;
    how = { x402 };
  } else {
    how = { memo: memos.length === 1 ? memos[0].parsed : null };
  }
  const purpose = { ref: o.ref };
  if (o.note) purpose.note = o.note;
  const payment = {
    amount: info.tokenAmount.amount, asset: info.mint, decimals: info.tokenAmount.decimals, from: info.authority,
    locator: { index, kind: "svm-top-level-ix", txVersion: tx.version === undefined ? "legacy" : tx.version },
    network: o.network, to, tx: o.tx, ...how,
  };
  const attempt = paymentAttemptOf(payment);
  if (attempt !== undefined) payment.attempt = attempt;
  let seller;
  if (o.sellerReceipt !== undefined) {
    const conflicts = sellerReceiptConflicts(sellerReceiptPayload(o.sellerReceipt), payment);
    if (conflicts.length) throw new Error(`bindReceipt: the seller's receipt does not match this payment: ${conflicts.join("; ")}`);
    seller = { format: o.sellerReceipt.format, sha256: contentSha256(o.sellerReceipt) };
  }
  const record = JSON.parse(canonicalize({
    labels: o.labels ?? [],
    payment,
    purpose,
    ...(response ? { response } : {}),
    ...(seller ? { seller } : {}),
  }));
  if (JSON.stringify(record) !== canonicalize(record)) throw new Error("record is not in canonical order (bug)");
  const content_sha256 = contentSha256(record);

  let agent;
  if (o.signer) {
    if (String(o.signer.address) !== info.authority) throw new Error(`signer ${o.signer.address} is not the transfer authority ${info.authority}`);
    if (typeof o.signer.signMessages !== "function") throw new Error("signer must implement signMessages (a @solana/kit MessagePartialSigner)");
    const statement = STATEMENT_PREFIX + content_sha256;
    const [dict] = await o.signer.signMessages([{ content: new TextEncoder().encode(statement), signatures: {} }]);
    const sig = dict?.[info.authority];
    if (!(sig instanceof Uint8Array) || sig.length !== 64) throw new Error("signer returned no 64-byte signature");
    agent = { alg: "ed25519-solana", key: info.authority, signature: bytesToBase64(sig), statement };
  }
  const pq = o.pqSigner ? attestPq(content_sha256, o.pqSigner) : undefined;
  return { version: VERSION, content_sha256, record, ...(agent ? { agent } : {}), ...(pq ? { pq } : {}), network: o.network };
}

/**
 * Verifies a receipt against the chain (the same code as the CLI). Returns { ok, checks }.
 * A `pq` signature is always checked when present; requirePq also fails a receipt without one.
 */
export function verifyReceipt(doc, { requireSignature = true, requirePq = false, rpcUrl, sellerReceipt, responseBody } = {}) {
  return verifyBinding(doc, { requireSig: requireSignature, requirePq, rpc: rpcUrl, sellerReceipt, responseBody });
}

/**
 * Offline check of a receipt document (no RPC): format, hash, payer signature, extensions.
 * Returns { ok, scope: "document", checks }; the transfer itself is NOT checked.
 */
export function verifyReceiptDocument(doc, { requireSignature = true, sellerReceipt, responseBody } = {}) {
  return verifyBindingDocument(doc, { requireSig: requireSignature, sellerReceipt, responseBody });
}
