// Pays 0.01 test SOL on Edgenet with an ML-DSA-44 wallet and writes the receipt.
//   node experiments/edgenet/selftest.mjs <out-dir>
// Both wallets are created here and forgotten when the process ends. Test tokens, no value.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { bytesToBase64 } from "../../verify-svm-core.mjs";
import { buildPayment, buildReceipt, clusterId, getPayment, rpc, throwawayWallet, verifyOffline, verifyOnCluster } from "./edgenet.mjs";

const out = process.argv[2];
if (!out) { console.error("usage: node selftest.mjs <out-dir>"); process.exit(2); }
const until = async (what, fn) => {
  for (let i = 0; i < 60; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 1000)); }
  throw new Error(`gave up waiting for ${what}`);
};

const payer = throwawayWallet(), seller = throwawayWallet();
const network = await clusterId();
const ref = `selftest-${new Date().toISOString().slice(0, 10)}-edgenet-pq-01`;
await rpc("requestAirdrop", [payer.address, 1_000_000_000]);
await until("the faucet", async () => (await rpc("getBalance", [payer.address, { commitment: "confirmed" }])).value > 0);

const { value: { blockhash } } = await rpc("getLatestBlockhash", [{ commitment: "confirmed" }]);
const { wire, id } = buildPayment({ payer, to: seller.address, lamports: 10_000_000, memo: ref, blockhash });
await rpc("sendTransaction", [bytesToBase64(wire), { encoding: "base64", preflightCommitment: "confirmed" }]);
const landed = await until("finality", () => getPayment(id));

const doc = buildReceipt({ payer, wire, network, ref, note: "Nirium self-test on Solana Edgenet: one ML-DSA-44 key signs the payment and the receipt", labels: ["selftest", "experiment"] });
const offline = verifyOffline(doc), online = await verifyOnCluster(doc);
for (const c of [...offline.checks, ...online.checks]) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.detail ? `  [${c.detail}]` : ""}`);
if (!offline.ok || !online.ok) process.exit(1);

writeFileSync(join(out, "solana-edgenet-pq-only.json"), JSON.stringify(doc, null, 2) + "\n");
// What the cluster answered, kept because it will be wiped. It is our copy, not proof on its own.
writeFileSync(join(out, "solana-edgenet-pq-only.rpc.json"), JSON.stringify({ fetchedAt: new Date().toISOString(), network, version: await rpc("getVersion"), getTransaction: landed }, null, 2) + "\n");
console.log(`tx ${id} slot ${landed.slot} bytes ${wire.length}`);
