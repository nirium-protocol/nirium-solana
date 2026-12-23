// The same API, with a limit below its price. Run: node refuse.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { createX402Fetch, createRulesPolicy, collectDecisions, bindDecision, verifyDecision, X402PolicyError, DEVNET } from "nirium-solana";

const signer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync("payer.json", "utf8"))));
const log = collectDecisions();
const policy = createRulesPolicy({ maxAmount: "5000", onDecision: log.onDecision }); // $0.005
const pay = createX402Fetch({ signer, network: DEVNET, maxAmountPerPayment: "1000000", policy });

try {
  await pay("http://localhost:4021/data");
} catch (e) {
  if (!(e instanceof X402PolicyError)) throw e;
  console.log("not signed:", e.message);
}

// Solana has nothing about this payment. The signed decision is its only record.
const refused = log.records.find((r) => r.outcome === "DENY");
const { doc } = await bindDecision(refused, { signer, ref: "order-43", note: "Over the agent's limit" });
writeFileSync("refusal.json", JSON.stringify(doc, null, 2));
console.log(doc.record.decision, (await verifyDecision(doc)).ok ? "VALID" : "INVALID");
