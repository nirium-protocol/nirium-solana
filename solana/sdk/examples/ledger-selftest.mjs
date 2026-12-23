// ledger-selftest.mjs - decisions and what happened after them, on Solana devnet:
//   1. a $0.01 payment held for a person (WAIT), then approved and paid with the same reference;
//   2. a $0.01 payment refused (DENY), then the seller lowers the price and $0.005 is paid with the
//      same reference.
// Each step leaves its receipt; checkDecisionOnLedger and compareReceipts read them back against the
// chain. Team self-test with test tokens; never usage.
//
//   NIRIUM_PAYER_KEYPAIR=<path> PAY_TO=<wallet> node examples/ledger-selftest.mjs --ref selftest-<date>-sol-ledger --out-dir <dir>

import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import express from "express";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import {
  x402Serve, createX402Fetch, settlementOf, bindReceipt, bindDecision, collectDecisions, createRulesPolicy,
  checkDecisionOnLedger, compareReceipts, DEVNET,
} from "../index.mjs";

const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const ref = arg("ref"), outDir = arg("out-dir");
const payTo = process.env.PAY_TO, keyPath = process.env.NIRIUM_PAYER_KEYPAIR;
if (!ref || !outDir || !keyPath || !payTo) { console.error("need --ref, --out-dir, NIRIUM_PAYER_KEYPAIR and PAY_TO"); process.exit(2); }

const PORT = 4021, url = `http://localhost:${PORT}/report`;
const signer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(keyPath, "utf8"))));
const feePayers = (await (await fetch("https://facilitator.payai.network/supported")).json())?.signers?.["solana:*"] ?? [];

/** Sells /report at `price` while `fn` runs. */
async function selling(price, fn) {
  const app = express();
  app.use((req, res, next) => { res.set("Connection", "close"); next(); }); // the next seller reuses the port
  app.use(x402Serve({ payTo, network: DEVNET, routes: { "GET /report": { price, description: "Nirium ledger selftest report" } } }));
  app.get("/report", (req, res) => res.json({ ok: true }));
  const server = createServer(app);
  await new Promise((r) => server.listen(PORT, r));
  try { return await fn(); } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
}

/** One attempt under `rules`: its decision receipt for `outcome` and, if it paid, its payment receipt. */
async function attempt(order, rules, outcome, note) {
  const seen = collectDecisions();
  const pay = createX402Fetch({ signer, network: DEVNET, maxAmountPerPayment: "10000", policy: createRulesPolicy({ ...rules, allowPayTo: [payTo], allowFeePayers: feePayers, onDecision: seen.onDecision }) });
  const res = await pay(url, { headers: { "X-Nirium-Ref": order } }).catch((e) => { if (!seen.records.length) throw e; return null; });
  const record = seen.records.find((r) => r.outcome === outcome);
  if (!record) throw new Error(`expected ${outcome}, got ${seen.records.map((r) => r.outcome)}`);
  const { doc: decision } = await bindDecision(record, { signer, ref: order, note, labels: ["selftest"] });
  const tx = res && settlementOf(res)?.transaction;
  return { decision, payment: tx ? await bindReceipt({ tx, network: DEVNET, ref: order, resource: url, note, labels: ["selftest"], signer }) : null };
}
const save = (name, doc) => writeFileSync(`${outDir}/solana-devnet-${name}.json`, JSON.stringify(doc, null, 2) + "\n");

const held = await selling("$0.01", async () => {
  const wait = await attempt(`${ref}-held`, { maxAmount: "10000", approvalAbove: "5000" }, "WAIT", "Report for the team: held until a person approves it");
  const go = await attempt(`${ref}-held`, { maxAmount: "10000" }, "ALLOWED", "Report for the team: approved by a person, then paid");
  return { wait: wait.decision, allowed: go.decision, payment: go.payment };
});
save("held-wait", held.wait); save("held-allowed", held.allowed); save("held-payment", held.payment);

const refused = await selling("$0.01", () => attempt(`${ref}-price`, { maxAmount: "5000" }, "DENY", "Report for the team: refused, $0.01 is above the $0.005 limit"));
const lower = await selling("$0.005", () => attempt(`${ref}-price`, { maxAmount: "5000" }, "ALLOWED", "Report for the team: the seller lowered the price to $0.005"));
save("price-deny", refused.decision); save("price-payment", lower.payment);

let failed = 0;
const expect = (what, got, want) => { const ok = got === want; if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}: ${got}`); };
const a = await checkDecisionOnLedger(held.wait);
expect("held, then paid", a.status, "observed");
expect("  the same transaction", a.payment?.tx, held.payment.record.payment.tx);
const b = await checkDecisionOnLedger(refused.decision);
expect("refused at $0.01", b.status, "not_observed");
expect("  same reference, other amount", b.related[0]?.differs.join(), "amount");
const c = await compareReceipts(held.allowed, held.payment);
expect("allowed next to paid", `${c.relation} ${c.differs.join()}`, "same_attempt ");
const d = await compareReceipts(refused.decision, lower.payment);
expect("refused next to the cheaper payment", `${d.relation} ${d.differs.join()}`, "same_reference amount");
expect("unrelated", (await compareReceipts(refused.decision, held.payment)).relation, "unrelated");
process.exitCode = failed ? 1 : 0;
