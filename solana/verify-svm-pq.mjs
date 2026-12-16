// verify-svm-pq.mjs - the post-quantum part of a Nirium Solana receipt.
//
// A receipt may carry, next to the payer's ed25519 `agent` signature, a second signature `pq`:
//   "pq": { "alg": "ml-dsa-44", "key": "<base64, 1312 bytes>", "signature": "<base64, 2420 bytes>" }
// ML-DSA-44 (NIST FIPS 204), pure, empty context, over the SAME statement `agent` signs:
//   nirium-audit-v1:<content_sha256>
// ML-DSA-44 and not the ML-DSA-65 of Nirium's EVM and Stellar receipts, because it is the ML-DSA
// parameter set the registry below stores.
//
// It protects the receipt, not the payment: the payment is still signed with ed25519.
//
// The signature alone does not say whose key it is. Know Your Quantum does: a program by the Solana
// Foundation (github.com/solana-foundation/know-your-quantum, MIT) where a wallet stores its
// post-quantum public key, with a signature by that key naming the wallet. A finalized record cannot
// change and carries the slot it was finalized in. The verifier accepts the key only if it is the
// payer's finalized record and it was finalized in a slot before the payment.
//
// Limits: the program is on devnet only, its repository is archived (checked 16 Dec 2026), and it is still
// upgradeable, so its upgrade authority is trusted. There is no registry on mainnet yet, so a `pq`
// block on a mainnet receipt fails here instead of being ignored.
//
// No Node-only APIs (runs in the browser like verify-svm-core.mjs). No keys, no writes.

import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { address, getAddressDecoder, getAddressEncoder, getBase58Encoder, getProgramDerivedAddress } from "@solana/kit";

export const PQ_ALG = "ml-dsa-44";
export const PQ_PUBLIC_KEY_BYTES = 1312;
export const PQ_SIGNATURE_BYTES = 2420;

const DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
/** Know Your Quantum per network, with the full genesis hash its registration message names. */
export const PQ_REGISTRY = Object.freeze({
  [DEVNET]: Object.freeze({
    program: "kyqg5nUcw7mZP8zR9omdRn4efvk9HsHkZFYJe51WPtn",
    genesis: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  }),
});

// Record layout (program/src/state/record.rs): discriminator, scheme, bump, status, slot u64 LE, owner, payload.
const SCHEME_ML_DSA_44 = 0;
const PAYLOAD_OFFSET = 44;
export const PQ_RECORD_BYTES = PAYLOAD_OFFSET + PQ_PUBLIC_KEY_BYTES + PQ_SIGNATURE_BYTES;
const STATEMENT_PREFIX = "nirium-audit-v1:";

function decodeBase64(s, label) {
  let out;
  try { out = Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); } catch { throw new Error(`${label} must be base64`); }
  let bin = ""; for (const b of out) bin += String.fromCharCode(b);
  if (typeof s !== "string" || btoa(bin) !== s) throw new Error(`${label} must be canonical base64`);
  return out;
}

/** sha-256 of the raw ML-DSA-44 public key, hex. A short name for the key in messages and UIs. */
export function pqKeyId(publicKey) {
  return bytesToHex(sha256(typeof publicKey === "string" ? decodeBase64(publicKey, "publicKey") : publicKey));
}

export function pqStatement(contentSha256) {
  if (typeof contentSha256 !== "string" || !/^[0-9a-f]{64}$/.test(contentSha256)) throw new Error("content_sha256 must be 64 lowercase hex chars");
  return STATEMENT_PREFIX + contentSha256;
}

/** Checks only the ML-DSA-44 signature of a `pq` block. Returns { ok, error? }, never throws. */
export function verifyPqSignature(pq, contentSha256) {
  if (typeof pq !== "object" || pq === null || Array.isArray(pq)) return { ok: false, error: "`pq` must be an object { alg, key, signature }" };
  if (pq.alg !== PQ_ALG) return { ok: false, error: `pq.alg must be "${PQ_ALG}" on Solana, got ${JSON.stringify(pq.alg)}` };
  let pk, sig, statement;
  try {
    pk = decodeBase64(pq.key, "pq.key");
    sig = decodeBase64(pq.signature, "pq.signature");
    statement = pqStatement(contentSha256);
  } catch (e) { return { ok: false, error: e.message }; }
  if (pk.length !== PQ_PUBLIC_KEY_BYTES) return { ok: false, error: `pq.key must be ${PQ_PUBLIC_KEY_BYTES} bytes, got ${pk.length}` };
  if (sig.length !== PQ_SIGNATURE_BYTES) return { ok: false, error: `pq.signature must be ${PQ_SIGNATURE_BYTES} bytes, got ${sig.length}` };
  let good = false;
  try { good = ml_dsa44.verify(sig, utf8ToBytes(statement), pk); } catch { good = false; }
  return good ? { ok: true } : { ok: false, error: "pq.signature does not verify over the statement" };
}

function registryOf(network) {
  const r = PQ_REGISTRY[network];
  if (!r) throw new Error(`no Know Your Quantum registry on ${network} yet`);
  return r;
}

/** The record address: PDA ["pq", owner, [scheme]]. */
export async function pqRecordAddress(network, owner) {
  const [pda] = await getProgramDerivedAddress({
    programAddress: address(registryOf(network).program),
    seeds: [utf8ToBytes("pq"), getAddressEncoder().encode(address(owner)), Uint8Array.of(SCHEME_ML_DSA_44)],
  });
  return pda;
}

/** What the post-quantum key signs to register: names the cluster, the program, the wallet and the scheme.
 *  `r` is a PQ_REGISTRY entry: { program, genesis }. */
export function pqRegistrationMessage(r, owner) {
  return concatBytes(
    utf8ToBytes("know-your-quantum/v1"),
    new Uint8Array(getBase58Encoder().encode(r.genesis)),
    new Uint8Array(getAddressEncoder().encode(address(r.program))),
    new Uint8Array(getAddressEncoder().encode(address(owner))),
    Uint8Array.of(SCHEME_ML_DSA_44),
  );
}

/** Decodes a record account. Throws when it is not a well-formed ML-DSA-44 record. */
export function decodePqRecord(data) {
  if (data.length !== PQ_RECORD_BYTES) throw new Error(`record is ${data.length} bytes, expected ${PQ_RECORD_BYTES}`);
  if (data[0] !== 1) throw new Error(`record discriminator is ${data[0]}, expected 1`);
  if (data[1] !== SCHEME_ML_DSA_44) throw new Error(`record scheme is ${data[1]}, expected ${SCHEME_ML_DSA_44} (ML-DSA-44)`);
  const key = data.slice(PAYLOAD_OFFSET, PAYLOAD_OFFSET + PQ_PUBLIC_KEY_BYTES);
  return {
    finalized: data[3] === 1,
    slot: Number(new DataView(data.buffer, data.byteOffset + 4, 8).getBigUint64(0, true)),
    owner: getAddressDecoder().decode(data.slice(12, 44)),
    publicKey: key,
    signature: data.slice(PAYLOAD_OFFSET + PQ_PUBLIC_KEY_BYTES),
  };
}

/**
 * Whether `pqKey` (base64) is the key `owner` registered, in a slot before `beforeSlot`.
 * status: "registered-before" | "registered-after" | "other-key" | "pending" | "bad-record" | "not-registered"
 * @param {(method: string, params: unknown[]) => Promise<any>} rpc JSON-RPC call
 */
export async function checkPqRegistration(rpc, network, owner, pqKey, beforeSlot) {
  const { program } = registryOf(network);
  const record = await pqRecordAddress(network, owner);
  const { value } = await rpc("getAccountInfo", [record, { commitment: "finalized", encoding: "base64" }]);
  // A plain transfer can create an empty system account at the address: not a registration.
  if (!value || value.owner !== program) return { status: "not-registered", record };
  let r;
  try {
    r = decodePqRecord(decodeBase64(value.data[0], "record"));
    if (r.owner !== owner) throw new Error(`record owner is ${r.owner}`);
  } catch (e) { return { status: "bad-record", record, error: e.message }; }
  const reg = { record, slot: r.slot, keyId: pqKeyId(r.publicKey) };
  if (!r.finalized) return { status: "pending", ...reg };
  // The program stores the payload without checking it, so the key's own signature is checked here.
  let holder = false;
  try { holder = ml_dsa44.verify(r.signature, pqRegistrationMessage(PQ_REGISTRY[network], owner), r.publicKey); } catch {}
  if (!holder) return { status: "bad-record", ...reg, error: "the registered key did not sign for this wallet" };
  if (reg.keyId !== pqKeyId(pqKey)) return { status: "other-key", ...reg };
  if (beforeSlot !== undefined && !(r.slot < beforeSlot)) return { status: "registered-after", ...reg };
  return { status: "registered-before", ...reg };
}
