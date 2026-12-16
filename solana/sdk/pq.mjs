// Post-quantum signature for Nirium receipts on Solana (ML-DSA-44, NIST FIPS 204). Devnet only.
//
//   const pq = pqKeygen();                                   // keep pq.seed safe; it rebuilds the pair
//   await registerPqKey({ signer, keys: pq, network: DEVNET }); // once, before the payments it covers
//   const doc = await bindReceipt({ ..., signer, pqSigner: pq });
//   await verifyReceipt(doc, { requirePq: true });
//
// The key is stored in Know Your Quantum, the Solana Foundation's registry program. A finalized
// record can never change, so a wallet has one ML-DSA-44 key there for good. The secret never leaves
// this process; Nirium never sees it. It protects the receipt, not the payment.

import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import {
  AccountRole, address, appendTransactionMessageInstructions, createTransactionMessage, getBase64EncodedWireTransaction,
  getSignatureFromTransaction, pipe, setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import { bytesToBase64 } from "../verify-svm-core.mjs";
import {
  PQ_ALG, PQ_REGISTRY, checkPqRegistration, pqKeyId, pqRecordAddress, pqRegistrationMessage, pqStatement, verifyPqSignature,
} from "../verify-svm-pq.mjs";
import { getNetwork, rpcCall } from "./networks.mjs";

export { PQ_ALG, PQ_REGISTRY, checkPqRegistration, pqKeyId, pqRecordAddress, verifyPqSignature };

const SEED_BYTES = 32;
const WRITE_CHUNK = 900; // fits a legacy-size (1,232 byte) transaction with two signers

/** New ML-DSA-44 key pair. Pass a 32-byte seed to rebuild one you already have. */
export function pqKeygen(seed) {
  const s = seed ?? globalThis.crypto.getRandomValues(new Uint8Array(SEED_BYTES));
  if (!(s instanceof Uint8Array) || s.length !== SEED_BYTES) throw new Error(`pqKeygen: seed must be ${SEED_BYTES} bytes`);
  const { publicKey, secretKey } = ml_dsa44.keygen(s);
  return { seed: s, publicKey, secretKey };
}

/** The `pq` block: ML-DSA-44 over nirium-audit-v1:<content_sha256>, the statement `agent` signs. */
export function attestPq(contentSha256, keys) {
  if (!keys?.publicKey || !keys?.secretKey) throw new Error("attestPq: keys need publicKey and secretKey");
  const signature = ml_dsa44.sign(utf8ToBytes(pqStatement(contentSha256)), keys.secretKey);
  return { alg: PQ_ALG, key: bytesToBase64(keys.publicKey), signature: bytesToBase64(signature) };
}

/** The registry instructions (Init, Write..., Finalize), grouped one array per transaction. */
export async function pqRegistrationInstructions({ owner, payer, keys, network }) {
  const registry = PQ_REGISTRY[network];
  if (!registry) throw new Error(`registerPqKey: no Know Your Quantum registry on ${network} yet`);
  const record = await pqRecordAddress(network, owner.address);
  const programAddress = address(registry.program);
  const ownerMeta = { address: owner.address, role: AccountRole.READONLY_SIGNER, signer: owner };
  const recordMeta = { address: record, role: AccountRole.WRITABLE };
  const proof = ml_dsa44.sign(pqRegistrationMessage(registry, owner.address), keys.secretKey);
  const payload = new Uint8Array(keys.publicKey.length + proof.length);
  payload.set(keys.publicKey); payload.set(proof, keys.publicKey.length);

  const groups = [[{
    programAddress, data: Uint8Array.of(0, 0),
    accounts: [
      { address: payer.address, role: AccountRole.WRITABLE_SIGNER, signer: payer }, ownerMeta, recordMeta,
      { address: address("11111111111111111111111111111111"), role: AccountRole.READONLY },
    ],
  }]];
  for (let at = 0; at < payload.length; at += WRITE_CHUNK) {
    const chunk = payload.slice(at, at + WRITE_CHUNK);
    const data = new Uint8Array(3 + chunk.length);
    data[0] = 1; data[1] = at & 0xff; data[2] = at >> 8; data.set(chunk, 3);
    groups.push([{ programAddress, data, accounts: [ownerMeta, recordMeta] }]);
  }
  groups.push([{ programAddress, data: Uint8Array.of(2), accounts: [ownerMeta, recordMeta] }]);
  return groups;
}

/**
 * Stores the ML-DSA-44 public key of `signer` in Know Your Quantum and finalizes it. Permanent.
 * The uploaded payload is read back and compared before finalizing.
 * @param {object} o { signer (KeyPairSigner, the paying wallet), keys (pqKeygen()), network, feePayer?, rpcUrl? }
 *   feePayer pays the rent and the fees; default is `signer`.
 * @returns {Promise<{ record, keyId, slot, txs }>}
 */
export async function registerPqKey({ signer, keys, network, feePayer = signer, rpcUrl }) {
  const url = rpcUrl ?? getNetwork(network).rpc;
  const rpc = (method, params) => rpcCall(url, method, params);
  const groups = await pqRegistrationInstructions({ owner: signer, payer: feePayer, keys, network });
  const record = await pqRecordAddress(network, signer.address);
  const program = PQ_REGISTRY[network].program;
  const read = async () => (await rpc("getAccountInfo", [record, { commitment: "confirmed", encoding: "base64" }])).value;

  const existing = await read();
  if (existing?.owner === program) {
    throw new Error(`registerPqKey: ${signer.address} already has an ML-DSA-44 record (${record}); a finalized one cannot change`);
  }

  const send = async (ixs) => {
    const { value: blockhash } = await rpc("getLatestBlockhash", [{ commitment: "confirmed" }]);
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(feePayer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash.blockhash, lastValidBlockHeight: BigInt(blockhash.lastValidBlockHeight) }, m),
      (m) => appendTransactionMessageInstructions(ixs, m),
    );
    const signed = await signTransactionMessageWithSigners(message);
    const tx = getSignatureFromTransaction(signed);
    await rpc("sendTransaction", [getBase64EncodedWireTransaction(signed), { encoding: "base64", preflightCommitment: "confirmed" }]);
    for (let i = 0; i < 60; i++) {
      const s = (await rpc("getSignatureStatuses", [[tx]])).value[0];
      if (s?.err) throw new Error(`registerPqKey: tx ${tx} failed: ${JSON.stringify(s.err)}`);
      if (s && s.confirmationStatus !== "processed") return tx;
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`registerPqKey: tx ${tx} not confirmed in time`);
  };

  const txs = [];
  const finalize = groups.pop();
  for (const g of groups) txs.push(await send(g));

  // Finalize is permanent: first make sure the chain holds exactly the bytes we meant to write.
  const want = groups.slice(1).map((g) => bytesToBase64(g[0].data.slice(3)));
  const stored = Uint8Array.from(atob((await read()).data[0]), (c) => c.charCodeAt(0)).slice(44);
  const got = want.map((_, i) => bytesToBase64(stored.slice(i * WRITE_CHUNK, (i + 1) * WRITE_CHUNK)));
  if (want.some((w, i) => w !== got[i])) throw new Error(`registerPqKey: the uploaded record ${record} differs from the key; not finalized`);
  txs.push(await send(finalize));

  const key = bytesToBase64(keys.publicKey);
  for (let i = 0; i < 60; i++) {
    const reg = await checkPqRegistration(rpc, network, signer.address, key);
    if (reg.status === "registered-before") return { record, keyId: reg.keyId, slot: reg.slot, txs };
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`registerPqKey: ${record} not finalized on chain in time; check it before paying`);
}
