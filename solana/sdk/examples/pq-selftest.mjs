// pq-selftest.mjs - post-quantum receipts on Solana devnet, end to end. Team self-test, never usage.
//   1. the payer stores its ML-DSA-44 key in Know Your Quantum (once; skipped if done)
//   2. pays $0.01 of devnet USDC with x402 (PayAI) to a local x402Serve seller
//   3. bindReceipt({ signer, pqSigner }) and verifyReceipt({ requirePq: true }) must pass
//   4. altered copies must fail: a flipped pq byte, a pq from another key, no pq, and the registered
//      key on a payment made BEFORE the registration (--before <older receipt of the same payer>)
//
//   NIRIUM_PAYER_KEYPAIR=<path> PAY_TO=<wallet> NIRIUM_PQ_SEED_FILE=<path> \
//     node examples/pq-selftest.mjs --ref selftest-<date>-sol-pq-01 [--before old.json] [--out-dir dir] [--new-key]
//
// FEE_PAYER_KEYPAIR (optional) pays the record's rent and fees. The seed file holds the ML-DSA-44
// seed (hex). It is created only with --new-key, mode 600, and never printed. Keep it out of any repo.

import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import express from "express";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  x402Serve, createX402Fetch, settlementOf, bindReceipt, verifyReceipt, createRulesPolicy, DEVNET, getNetwork, REF_RE,
  pqKeygen, attestPq, registerPqKey, checkPqRegistration,
} from "../index.mjs";
import { bytesToBase64, base64ToBytes } from "../../verify-svm-core.mjs";
import { rpcCall } from "../networks.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : d; };
const ref = arg("ref");
const outDir = arg("out-dir");
const before = arg("before");
const keyPath = process.env.NIRIUM_PAYER_KEYPAIR;
const payTo = process.env.PAY_TO;
const seedFile = process.env.NIRIUM_PQ_SEED_FILE;
if (!ref || !REF_RE.test(ref) || !keyPath || !payTo || !seedFile) { console.error("need --ref, NIRIUM_PAYER_KEYPAIR, PAY_TO and NIRIUM_PQ_SEED_FILE"); process.exit(2); }
const network = DEVNET;
const rpcUrl = process.env.SOLANA_RPC_URL || getNetwork(network).rpc;
const signerFrom = (p) => createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));

if (process.argv.includes("--new-key")) {
  // "wx": create only if absent, in one step, so an existing seed is never overwritten.
  try {
    writeFileSync(seedFile, JSON.stringify({ alg: "ml-dsa-44", network, seed: bytesToHex(pqKeygen().seed) }) + "\n", { mode: 0o600, flag: "wx" });
    console.log("new ML-DSA-44 seed written (600)");
  } catch (e) { if (e.code !== "EEXIST") throw e; console.log("seed file already exists; using it"); }
}
const pq = pqKeygen(hexToBytes(JSON.parse(readFileSync(seedFile, "utf8")).seed));
const signer = await signerFrom(keyPath);
const save = (name, doc) => { if (outDir) writeFileSync(`${outDir}/${name}`, JSON.stringify(doc, null, 2) + "\n"); };
let failed = 0;
const expect = async (label, doc, opts, want) => {
  const res = await verifyReceipt(doc, { rpcUrl, ...opts });
  if (res.ok !== want) failed++;
  console.log(`${res.ok === want ? "OK " : "BAD"} ${label}: ${res.ok ? "VALID" : "INVALID"} (expected ${want ? "VALID" : "INVALID"}), ${res.checks.filter((c) => c.ok).length}/${res.checks.length} checks`);
  for (const c of res.checks) if (c.name.startsWith("pq") || !c.ok) console.log(`      ${c.ok ? "PASS" : "FAIL"} ${c.name}  [${c.detail}]`);
};

// 1. Registration (once).
const key = bytesToBase64(pq.publicKey);
const reg = await checkPqRegistration((m, p) => rpcCall(rpcUrl, m, p), network, signer.address, key);
if (reg.status === "not-registered") {
  const feePayer = process.env.FEE_PAYER_KEYPAIR ? await signerFrom(process.env.FEE_PAYER_KEYPAIR) : signer;
  const r = await registerPqKey({ signer, keys: pq, network, feePayer, rpcUrl });
  console.log(`registered ${signer.address}: record ${r.record} slot ${r.slot} keyId ${r.keyId}\n  ${r.txs.join("\n  ")}`);
} else if (reg.status === "registered-before") {
  console.log(`already registered: record ${reg.record} slot ${reg.slot}`);
} else { console.error(`registration is "${reg.status}" (${reg.error ?? reg.record})`); process.exit(1); }

// 2-3. Pay, bind with pq, verify.
const app = express();
app.use(x402Serve({ payTo, network, routes: { "GET /data": { price: "$0.01", description: "Nirium pq selftest resource" } } }));
app.get("/data", (req, res) => res.json({ ok: true, at: new Date().toISOString() }));
const server = createServer(app);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
try {
  const pay = createX402Fetch({
    signer, network, maxAmountPerPayment: "10000", rpcUrl,
    policy: createRulesPolicy({ maxAmount: "10000", allowPayTo: [payTo] }),
  });
  const res = await pay(`http://127.0.0.1:${server.address().port}/data`);
  const s = settlementOf(res);
  if (!s) throw new Error(`nothing settled (HTTP ${res.status})`);
  console.log(`paid: tx ${s.transaction}`);
  const doc = await bindReceipt({
    tx: s.transaction, network, ref, signer, pqSigner: pq, labels: ["selftest"], rpcUrl,
    resource: "nirium-pq-selftest", note: "Nirium post-quantum receipt selftest on Solana devnet",
  });
  save("solana-devnet-pq-binding.json", doc);
  await expect("receipt with pq, requirePq", doc, { requirePq: true }, true);

  // 4. Altered copies.
  const sig = base64ToBytes(doc.pq.signature); sig[200] ^= 1;
  const flipped = { ...doc, pq: { ...doc.pq, signature: bytesToBase64(sig) } };
  save("solana-devnet-pq-tampered-signature.json", flipped);
  await expect("pq signature with one byte flipped", flipped, {}, false);

  const otherKey = { ...doc, pq: attestPq(doc.content_sha256, pqKeygen()) };
  save("solana-devnet-pq-other-key.json", otherKey);
  await expect("valid ML-DSA signature from a key the payer never registered", otherKey, {}, false);

  const { pq: _, ...noPq } = doc;
  await expect("same receipt without pq, requirePq", noPq, { requirePq: true }, false);
  await expect("same receipt without pq, default", noPq, {}, true);

  if (before) {
    const old = JSON.parse(readFileSync(before, "utf8"));
    const late = { ...old, pq: attestPq(old.content_sha256, pq) };
    save("solana-devnet-pq-registered-after.json", late);
    await expect("registered key on a payment made before the registration", late, {}, false);
  }
} finally { server.close(); }
console.log(failed ? `${failed} unexpected result(s)` : "all results as expected");
process.exit(failed ? 1 : 0);
