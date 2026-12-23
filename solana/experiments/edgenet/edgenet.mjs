// edgenet.mjs - a payment and its receipt, both signed by one ML-DSA-44 key, on Solana Edgenet.
//
// EXPERIMENT. Edgenet is Solana's public post-quantum test cluster: test tokens, and it is wiped
// from time to time. This is not part of the nirium-solana package and not the receipt format it
// uses (nirium-payment-binding-v1). It exists to learn what changes when a wallet has no ed25519 key.
//
// What changes: a wallet's address comes from its ML-DSA-44 key (SIMD-0759, "typed signer"), so the
// receipt needs no registry to say whose post-quantum key signed it. The key hashes to the payer.
//
// Because the cluster is wiped, the receipt carries the signed transaction. Offline that proves the
// payer signed exactly this payment. It does not prove the payment landed: that needs the cluster.
//
// Transaction v2 = the v1 layout (SIMD-0385) with version byte 130 and typed signatures (SIMD-0759).

import { ed25519 } from "@noble/curves/ed25519.js";
import { blake3 } from "@noble/hashes/blake3.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { getAddressDecoder, getAddressEncoder } from "@solana/kit";
import { STATEMENT_PREFIX, base64ToBytes, bytesToBase64, contentSha256 } from "../../verify-svm-core.mjs";

export const RPC = "https://edgenet.solana.com";
export const VERSION = "nirium-edgenet-experiment-1";
export const ALG = "ml-dsa-44-typed-signer";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const TX_VERSION = 130;
const SCHEME_ML_DSA_44 = 1;
const PK_BYTES = 1312, SIG_BYTES = 2420;

const toBytes = (addr) => new Uint8Array(getAddressEncoder().encode(addr));
const toAddr = (bytes) => getAddressDecoder().decode(bytes);
const le = (n, size) => Uint8Array.from({ length: size }, (_, i) => Number((BigInt(n) >> BigInt(8 * i)) & 255n));
const readLe = (b) => b.reduceRight((n, x) => (n << 8n) | BigInt(x), 0n);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const onCurve = (b) => { try { ed25519.Point.fromBytes(b); return true; } catch { return false; } };

/** The address of an ML-DSA-44 key for one bump, or null when it falls on the ed25519 curve. */
export function typedSignerAddress(publicKey, bump) {
  const a = sha256(concatBytes(
    utf8ToBytes("typed-signer"), Uint8Array.of(SCHEME_ML_DSA_44), sha256(publicKey), Uint8Array.of(bump),
    toBytes(SYSTEM_PROGRAM), utf8ToBytes("ProgramDerivedAddress"),
  ));
  return onCurve(a) ? null : toAddr(a);
}

/** A new wallet that only exists in this process. It never writes its key anywhere. */
export function throwawayWallet() {
  const seed = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const { publicKey, secretKey } = ml_dsa44.keygen(sha256(concatBytes(utf8ToBytes("solana-ml-dsa-44-key-derive-v1"), seed)));
  for (let bump = 255; bump >= 0; bump--) {
    const address = typedSignerAddress(publicKey, bump);
    if (address) return { publicKey, secretKey, address, bump };
  }
  throw new Error("no off-curve address for this key");
}

/** A SOL transfer plus a Memo, signed by `payer`. Returns the wire bytes and the transaction id. */
export function buildPayment({ payer, to, lamports, memo, blockhash }) {
  const keys = [toBytes(payer.address), toBytes(to), toBytes(SYSTEM_PROGRAM), toBytes(MEMO_PROGRAM)];
  const ixs = [
    { program: 2, accounts: [0, 1], data: concatBytes(le(2, 4), le(lamports, 8)) },
    { program: 3, accounts: [], data: utf8ToBytes(memo) },
  ];
  const message = concatBytes(
    Uint8Array.of(TX_VERSION, 1, 0, 2), le(0b1100, 4), toBytes(blockhash), Uint8Array.of(ixs.length, keys.length), ...keys,
    le(200_000, 4), le(262_144, 4), // compute unit limit, loaded accounts data size limit
    ...ixs.map((ix) => concatBytes(Uint8Array.of(ix.program, ix.accounts.length), le(ix.data.length, 2))),
    ...ixs.map((ix) => concatBytes(Uint8Array.from(ix.accounts), ix.data)),
  );
  const signature = ml_dsa44.sign(message, payer.secretKey, { context: toBytes(payer.address) });
  return { wire: concatBytes(message, Uint8Array.of(SCHEME_ML_DSA_44, payer.bump), payer.publicKey, signature), id: transactionId(message) };
}

const transactionId = (message) => bytesToHex(blake3(concatBytes(utf8ToBytes("solana-tx-message-v1"), message)));

/** Reads a v2 transaction with a single ML-DSA-44 signer. Throws on anything else, including spare bytes. */
export function parsePayment(wire) {
  let at = 0;
  const take = (n) => { if (at + n > wire.length) throw new Error("transaction is cut short"); return wire.slice(at, (at += n)); };
  const byte = () => take(1)[0];
  if (byte() !== TX_VERSION) throw new Error("not a v2 transaction");
  if (byte() !== 1) throw new Error("expected exactly one signer");
  take(2);
  const mask = Number(readLe(take(4)));
  const blockhash = toAddr(take(32));
  const numIxs = byte(), numKeys = byte();
  const keys = Array.from({ length: numKeys }, () => toAddr(take(32)));
  for (let m = mask; m; m &= m - 1) take(4);
  const heads = Array.from({ length: numIxs }, () => ({ program: byte(), accounts: byte(), data: Number(readLe(take(2))) }));
  const instructions = heads.map((h) => ({ program: keys[h.program], accounts: [...take(h.accounts)].map((i) => keys[i]), data: take(h.data) }));
  const message = wire.slice(0, at);
  if (byte() !== SCHEME_ML_DSA_44) throw new Error("the signer is not ML-DSA-44");
  const bump = byte(), publicKey = take(PK_BYTES), signature = take(SIG_BYTES);
  if (at !== wire.length) throw new Error("bytes left after the signature");
  return { message, id: transactionId(message), payer: keys[0], blockhash, instructions, bump, publicKey, signature };
}

/** The receipt: what the payment was for, signed by the same key that signed the payment. */
export function buildReceipt({ payer, wire, network, note, ref, labels = [] }) {
  const tx = parsePayment(wire);
  const index = tx.instructions.findIndex((ix) => ix.program === SYSTEM_PROGRAM);
  const transfer = tx.instructions[index];
  const memo = tx.instructions.find((ix) => ix.program === MEMO_PROGRAM);
  const record = {
    labels,
    payment: {
      amount: readLe(transfer.data.slice(4)).toString(), asset: "SOL", decimals: 9, from: tx.payer, to: transfer.accounts[1],
      tx: tx.id, locator: { index, kind: "svm-top-level-ix", txVersion: 2 }, memo: new TextDecoder().decode(memo.data), network,
    },
    purpose: { note, ref },
  };
  const hash = contentSha256(record);
  const statement = STATEMENT_PREFIX + hash;
  return {
    version: VERSION, network, content_sha256: hash, record,
    agent: {
      alg: ALG, key: bytesToBase64(payer.publicKey), bump: payer.bump, statement,
      // Empty context. Transactions use the address as context, so neither signature can pass for the other.
      signature: bytesToBase64(ml_dsa44.sign(utf8ToBytes(statement), payer.secretKey)),
    },
    transaction: bytesToBase64(wire),
  };
}

function canonicalBase64(s) {
  const b = base64ToBytes(s);
  if (bytesToBase64(b) !== s) throw new Error("not canonical base64");
  return b;
}

/** Everything that can be checked without the cluster. */
export function verifyOffline(doc) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok: !!ok, detail });
  const done = () => ({ ok: checks.every((c) => c.ok), checks });
  const p = doc?.record?.payment ?? {}, a = doc?.agent ?? {};
  add(`version == ${VERSION}`, doc?.version === VERSION);
  let hash;
  try { hash = contentSha256(doc.record); } catch (e) { hash = `(${e.message})`; }
  add("content_sha256 == sha256(canonical(record))", doc?.content_sha256 === hash, `computed=${hash}`);
  add("network == record.payment.network", !!p.network && doc?.network === p.network);

  let key, sig, wire, tx;
  try { key = canonicalBase64(a.key); sig = canonicalBase64(a.signature); wire = canonicalBase64(doc.transaction); tx = parsePayment(wire); } catch (e) {
    add("key, signature and transaction are readable", false, e.message);
    return done();
  }
  add(`agent.alg == ${ALG}`, a.alg === ALG);
  add("payment.from is the address of agent.key (no registry)", key.length === PK_BYTES && Number.isInteger(a.bump) && a.bump >= 0 && a.bump <= 255 && typedSignerAddress(key, a.bump) === p.from);
  add("agent.statement == nirium-audit-v1:<content_sha256>", a.statement === STATEMENT_PREFIX + hash);
  add("ML-DSA-44 signature over the receipt", mldsa(sig, utf8ToBytes(String(a.statement)), key));

  add("the same key signed the payment", same(tx.publicKey, key) && tx.bump === a.bump && tx.payer === p.from);
  add("ML-DSA-44 signature over the payment", mldsa(tx.signature, tx.message, tx.publicKey, toBytes(tx.payer)));
  add("payment.tx is the id of that transaction", p.tx === tx.id, `computed=${tx.id}`);
  const ix = tx.instructions[p.locator?.index];
  add("the instruction is a SOL transfer", p.locator?.kind === "svm-top-level-ix" && p.locator?.txVersion === 2 && ix?.program === SYSTEM_PROGRAM && ix.data.length === 12 && readLe(ix.data.slice(0, 4)) === 2n && ix.accounts.length === 2);
  add("asset is SOL with 9 decimals", p.asset === "SOL" && p.decimals === 9);
  add("transfer.from and transfer.to match", ix?.accounts[0] === p.from && ix?.accounts[1] === p.to);
  add("transfer amount matches", ix && p.amount === readLe(ix.data.slice(4)).toString());
  const memos = tx.instructions.filter((i) => i.program === MEMO_PROGRAM);
  add("exactly one Memo, and it is payment.memo", memos.length === 1 && typeof p.memo === "string" && same(memos[0].data, utf8ToBytes(p.memo)));
  return done();
}

function mldsa(signature, message, key, context) {
  try { return ml_dsa44.verify(signature, message, key, context ? { context } : undefined); } catch { return false; }
}

export async function rpc(method, params = [], url = RPC) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  if (!res.ok) throw new Error(`${method}: RPC error HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

/** CAIP-2 style id of the running cluster. It changes when Edgenet restarts from a new genesis. */
export const clusterId = async (url) => `solana:${(await rpc("getGenesisHash", [], url)).slice(0, 32)}`;
export const getPayment = (id, url) => rpc("getTransaction", [id, { encoding: "base64", commitment: "finalized", maxSupportedTransactionVersion: 2 }], url);

/** Whether the payment landed. Only possible while the cluster still holds it. */
export async function verifyOnCluster(doc, url) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok: !!ok, detail });
  const network = await clusterId(url);
  add("this is the cluster the receipt names", network === doc.network, `cluster=${network}`);
  const tx = await getPayment(doc.record.payment.tx, url);
  add("the payment is finalized", !!tx, tx ? `slot=${tx.slot}` : "not found (Edgenet is wiped from time to time)");
  if (tx) {
    add("it succeeded", tx.meta?.err === null);
    add("the cluster holds the same bytes", tx.transaction?.[0] === doc.transaction);
  }
  return { ok: checks.every((c) => c.ok), checks };
}
