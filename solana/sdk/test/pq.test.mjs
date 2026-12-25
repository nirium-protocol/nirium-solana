// Post-quantum receipts on Solana, no network: the registry's published test vector, the record
// layout, and every way a `pq` block must fail. The RPC is a fake that serves one account.
import test from "node:test";
import assert from "node:assert/strict";
import { createKeyPairSignerFromPrivateKeyBytes } from "@solana/kit";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { pqKeygen, attestPq, registerPqKey, bindReceipt, checkPqRegistration, pqRecordAddress, pqKeyId, verifyPqSignature, DEVNET, MAINNET, PQ_REGISTRY } from "../index.mjs";
import { pqRegistrationInstructions } from "../pq.mjs";
import { pqRegistrationMessage, PQ_RECORD_BYTES } from "../../verify-svm-pq.mjs";
import { bytesToBase64, base64ToBytes, verifyBinding } from "../../verify-svm-core.mjs";

// solana-foundation/know-your-quantum README, "Test vectors" (mainnet genesis hash, scheme 0).
const VECTOR = {
  genesis: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  owner: "9C6hybhQ6Aycep9jaUnP6uL9ZYvDjUp1aSkFWPUFJtpj",
  message: "6b6e6f772d796f75722d7175616e74756d2f763145296998a6f8e2a784db5d9f95e18fc23f70441a1039446801089879b08c7ef00b443e3ab2a0f6a26d3b439835337a0c302f1c1a804dcb2e2ff7a0efe41ad69b79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad04966400",
  seed: "92998fc0d255f6fd35e9780546db390899b51b3614087970696be3da56a15e05",
  pkSha256: "1e4ab0866b8269d01436dd58c589a90cd7e88fc330b7c4492420b65a2130bfeb",
};
const HASH = "ab".repeat(32);
const owner = await createKeyPairSignerFromPrivateKeyBytes(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
const keys = pqKeygen(new Uint8Array(32).fill(7));
const keyB64 = bytesToBase64(keys.publicKey);

// Runs the registry's instructions the way the program does (program/src/state/record.rs).
async function recordOf({ signer = owner, pq = keys, slot = 100, finalize = true } = {}) {
  const groups = await pqRegistrationInstructions({ owner: signer, payer: signer, keys: pq, network: DEVNET });
  const data = new Uint8Array(PQ_RECORD_BYTES);
  for (const { data: ix } of groups.flat()) {
    if (ix[0] === 0) { data[0] = 1; data[1] = ix[1]; data.set(base58(signer.address), 12); }
    if (ix[0] === 1) data.set(ix.slice(3), 44 + (ix[1] | (ix[2] << 8)));
    if (ix[0] === 2 && finalize) { data[3] = 1; new DataView(data.buffer).setBigUint64(4, BigInt(slot), true); }
  }
  return data;
}
function base58(a) {
  const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = 0n; for (const c of a) n = n * 58n + BigInt(A.indexOf(c));
  return hexToBytes(n.toString(16).padStart(64, "0"));
}
const rpcWith = (data, program = PQ_REGISTRY[DEVNET].program) => async (method) => {
  assert.equal(method, "getAccountInfo");
  return { value: data ? { owner: program, data: [bytesToBase64(data), "base64"] } : null };
};
const status = async (data, opts = {}) =>
  (await checkPqRegistration(rpcWith(data, opts.program), DEVNET, (opts.signer ?? owner).address, opts.key ?? keyB64, opts.before ?? 200)).status;

test("matches the published Know Your Quantum test vector", async () => {
  const pk = pqKeygen(hexToBytes(VECTOR.seed)).publicKey;
  assert.equal(owner.address, VECTOR.owner);
  assert.equal(bytesToHex(pqRegistrationMessage({ ...PQ_REGISTRY[DEVNET], genesis: VECTOR.genesis }, owner.address)), VECTOR.message);
  assert.equal(bytesToHex(sha256(pk)), VECTOR.pkSha256);
});

test("registration instructions rebuild the exact record, one transaction-sized write at a time", async () => {
  const groups = await pqRegistrationInstructions({ owner, payer: owner, keys, network: DEVNET });
  assert.equal(groups.length, 7); // init, 5 writes, finalize
  for (const [ix] of groups) assert.ok(ix.data.length <= 903);
  const data = await recordOf();
  assert.deepEqual(data.slice(44, 44 + 1312), keys.publicKey);
  assert.equal(await status(data), "registered-before");
});

test("registration: every case that must not be accepted", async () => {
  const good = await recordOf();
  assert.equal(await status(null), "not-registered");
  assert.equal(await status(good, { program: "11111111111111111111111111111111" }), "not-registered");
  assert.equal(await status(await recordOf({ finalize: false })), "pending");
  assert.equal(await status(good, { before: 100 }), "registered-after", "same slot is not before");
  assert.equal(await status(good, { before: 99 }), "registered-after");
  assert.equal(await status(good, { key: bytesToBase64(pqKeygen().publicKey) }), "other-key");
  const stolen = good.slice(); stolen[44 + 1312 + 5] ^= 1;
  assert.equal(await status(stolen), "bad-record", "the key's own signature must verify");
  const otherOwner = good.slice(); otherOwner[12] ^= 1;
  assert.equal(await status(otherOwner), "bad-record");
  const scheme = good.slice(); scheme[1] = 1;
  assert.equal(await status(scheme), "bad-record");
  assert.equal(await status(good.slice(0, 3000)), "bad-record");
});

test("someone else's registration, copied to another wallet's record, is refused", async () => {
  const other = await createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(9));
  const data = await recordOf(); // key and proof name `owner`
  data.set(base58(other.address), 12);
  assert.equal(await status(data, { signer: other }), "bad-record");
});

test("pq signature: valid, and each malformed or altered block fails without throwing", () => {
  const pq = attestPq(HASH, keys);
  assert.deepEqual(verifyPqSignature(pq, HASH), { ok: true });
  const flipped = base64ToBytes(pq.signature); flipped[10] ^= 1;
  const bad = [
    null, "x", [], {}, { ...pq, alg: "ml-dsa-65" }, { ...pq, signature: bytesToBase64(flipped) },
    { ...pq, signature: pq.signature + "\n" }, { ...pq, signature: pq.signature.slice(0, -4) }, { ...pq, key: 5 },
    { ...pq, key: bytesToBase64(pqKeygen().publicKey) }, { ...pq, key: "" },
  ];
  for (const b of bad) assert.equal(verifyPqSignature(b, HASH).ok, false, JSON.stringify(b)?.slice(0, 60));
  assert.equal(verifyPqSignature(pq, "cd".repeat(32)).ok, false, "another receipt's hash");
  const ctx = ml_dsa44.sign(new TextEncoder().encode(`nirium-audit-v1:${HASH}`), keys.secretKey, { context: new Uint8Array([1]) });
  assert.equal(verifyPqSignature({ ...pq, signature: bytesToBase64(ctx) }, HASH).ok, false, "context must be empty");
});

// A whole receipt through verifyBinding, with a fake RPC for genesis and the registry.
const doc = (extra) => ({
  version: "nirium-payment-binding-v1", content_sha256: HASH, network: DEVNET, ...extra,
  record: { payment: { amount: "1", asset: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", decimals: 6, from: owner.address, to: owner.address, tx: "1".repeat(64), network: extra?.network ?? DEVNET, locator: { index: 0, kind: "svm-top-level-ix" }, memo: null } },
});
const TX = { slot: 200, meta: { err: null }, version: 0, transaction: { message: { instructions: [], accountKeys: [] } } };
async function pqChecks(d, opts = {}) {
  const real = globalThis.fetch;
  const account = opts.account === undefined ? await recordOf() : opts.account;
  globalThis.fetch = async (_, { body }) => {
    const { method } = JSON.parse(body);
    const result = method === "getGenesisHash" ? PQ_REGISTRY[DEVNET].genesis : await rpcWith(account)(method);
    return new Response(JSON.stringify({ result }));
  };
  try {
    const { checks } = await verifyBinding(d, { requireSig: false, txOverride: TX, ...opts });
    return checks.filter((c) => c.name.startsWith("pq:") || c.name.includes("slh")).map((c) => c.ok);
  } finally { globalThis.fetch = real; }
}

test("verifyBinding: pq is checked whenever present, and requirePq fails a receipt without it", async () => {
  const pq = attestPq(HASH, keys);
  assert.deepEqual(await pqChecks(doc({ pq })), [true, true]);
  assert.deepEqual(await pqChecks(doc({ pq }), { account: null }), [true, false]);
  assert.deepEqual(await pqChecks(doc({ pq: null })), [false], "pq: null is not the same as no pq");
  assert.deepEqual(await pqChecks(doc({})), []);
  assert.deepEqual(await pqChecks(doc({}), { requirePq: true }), [false]);
  assert.deepEqual(await pqChecks(doc({ pq, network: MAINNET })), [true, false], "no registry on mainnet");
  assert.deepEqual(await pqChecks(doc({ slh: {} })), [false]);
});

test("the SDK refuses to sign or register where there is no registry", async () => {
  await assert.rejects(registerPqKey({ signer: owner, keys, network: MAINNET }), /no Know Your Quantum registry/);
  await assert.rejects(bindReceipt({ tx: "t", network: MAINNET, ref: "r", signer: owner, pqSigner: keys }), /no Know Your Quantum registry/);
  await assert.rejects(bindReceipt({ tx: "t", network: DEVNET, ref: "r", pqSigner: keys }), /signer is required/);
  assert.throws(() => pqKeygen(new Uint8Array(31)), /32 bytes/);
  assert.equal(pqKeyId(keyB64), pqKeyId(keys.publicKey));
  assert.equal((await pqRecordAddress(DEVNET, owner.address)).length > 30, true);
});
