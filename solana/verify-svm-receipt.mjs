#!/usr/bin/env node
// verify-svm-receipt.mjs - command line for the Solana receipt verifier.
//
// Usage:
//   node verify-svm-receipt.mjs <binding.json> [--no-sig] [--require-pq] [--rpc <url>]
//                               [--seller-receipt <seller.json>] [--response-body <file>] [--json]
//   --seller-receipt and --response-body check record.seller and record.response against what you
//   have (docs/receipt-extensions-v1.md); without them those fields are reported as not checked.
//
// A decision receipt (nirium-decision-v1) is checked too, and can be taken to the chain
// (docs/ledger-check-v1.md):
//   node verify-svm-receipt.mjs <decision.json> [--ledger [--since <ISO date>]] [--compare <payment.json>]
//
// Every check lives in verify-svm-core.mjs, the same file verifyReceipt() and the browser run.
// This file only reads the receipt, prints the checks and sets the exit code:
// 0 = every check passed, 1 = at least one failed (or not finalized yet), 2 = bad input,
// 3 = the receipt is fine but --ledger could not know. --ledger answers 0 for observed AND for
// not_observed: read the LEDGER line, or "status" with --json.

import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { verifyBinding } from "./verify-svm-core.mjs";
import { verifyDecision } from "./sdk/decision.mjs";
import { checkDecisionOnLedger, compareReceipts } from "./sdk/ledger.mjs";

export * from "./verify-svm-core.mjs";

async function decisionMain(doc, { args, valueOf, rpc }) {
  const json = args.includes("--json");
  const out = { receipt: await verifyDecision(doc) };
  if (!json) for (const c of out.receipt.checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.detail ? "  [" + c.detail + "]" : ""}`);
  if (!json) console.log(out.receipt.ok ? "RESULT: VALID" : "RESULT: INVALID");
  let ok = out.receipt.ok;
  if (ok && args.includes("--ledger")) {
    out.ledger = await checkDecisionOnLedger(doc, { rpc, since: valueOf("--since") });
    const l = out.ledger;
    if (!json) {
      console.log(`LEDGER: ${l.status}${l.reason ? ` (${l.reason}: ${l.detail ?? ""})` : ""}${l.payment ? `  tx=${l.payment.tx} time=${l.payment.time}` : ""}`);
      console.log(`  read: finalized slots ${l.range.fromSlot} to ${l.range.toSlot} (${l.range.fromTime} to ${l.range.toTime}), ${l.read.signatures} transactions of ${l.read.accounts.join(" and ")}`);
      for (const x of l.related) console.log(`  similar, not the same (${x.differs.join(", ")}): tx=${x.tx} amount=${x.amount} memo=${JSON.stringify(x.memo)}`);
      for (const x of l.failed) console.log(`  failed on chain, no money moved: tx=${x.tx}`);
    }
  }
  if (ok && valueOf("--compare")) {
    out.compare = await compareReceipts(doc, JSON.parse(readFileSync(valueOf("--compare"), "utf8")), { rpc });
    ok = out.compare.payment.ok;
    if (!json) {
      console.log(`COMPARE: ${out.compare.relation}, differs: ${out.compare.differs.join(", ") || "nothing"}${out.compare.tx.read ? "" : " (the transaction could not be read)"}`);
      for (const r of out.compare.rows) console.log(`  ${r.equal === null ? "    " : r.equal ? "same" : "DIFF"}  ${r.field}: authorized=${r.authorized} receipt=${r.receipt} chain=${r.chain ?? "(not on chain)"}`);
      console.log(`  payment receipt: ${out.compare.payment.ok ? "VALID" : "INVALID"}`);
    }
  }
  if (json) console.log(JSON.stringify(out, null, 2));
  return !ok ? 1 : out.ledger?.status === "unknown" ? 3 : 0;
}

async function main() {
  const args = process.argv.slice(2);
  const valueFlags = ["--rpc", "--seller-receipt", "--response-body", "--since", "--compare"];
  const valueOf = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const isValue = (i) => valueFlags.some((f) => args[i - 1] === f);
  const file = args.find((a, i) => !a.startsWith("--") && !isValue(i));
  if (!file) { console.error("usage: node verify-svm-receipt.mjs <binding.json> [--no-sig] [--require-pq] [--rpc url] [--seller-receipt seller.json] [--response-body file] [--json]\n       node verify-svm-receipt.mjs <decision.json> [--ledger [--since date]] [--compare payment.json] [--rpc url] [--json]"); process.exit(2); }
  const opts = { requireSig: !args.includes("--no-sig"), requirePq: args.includes("--require-pq"), rpc: valueOf("--rpc") };
  try {
    if (valueOf("--seller-receipt")) opts.sellerReceipt = JSON.parse(readFileSync(valueOf("--seller-receipt"), "utf8"));
    if (valueOf("--response-body")) opts.responseBody = new Uint8Array(readFileSync(valueOf("--response-body")));
  } catch (e) { console.error(`bad --seller-receipt or --response-body file: ${e.message}`); process.exit(2); }
  let doc;
  try { doc = JSON.parse(readFileSync(file, "utf8")); } catch (e) { console.error(`bad binding file: ${e.message}`); process.exit(2); }
  if (doc?.version === "nirium-decision-v1") {
    try { process.exit(await decisionMain(doc, { args, valueOf, rpc: opts.rpc })); } catch (e) { console.error(`bad input: ${e.message}`); process.exit(2); }
  }
  let res;
  try { res = await verifyBinding(doc, opts); } catch (e) { console.error(`bad input: ${e.message}`); process.exit(2); }
  if (args.includes("--json")) console.log(JSON.stringify(res, null, 2));
  else {
    for (const c of res.checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.detail ? "  [" + c.detail + "]" : ""}`);
    console.log(res.ok ? "RESULT: VALID" : "RESULT: INVALID");
  }
  process.exit(res.ok ? 0 : 1);
}

// Run main() when executed directly, including through the npm bin symlink: compare real paths,
// or a symlinked call would skip main() and exit 0 without checking anything.
const invokedPath = (() => { try { return realpathSync(process.argv[1]); } catch { return undefined; } })();
if (invokedPath && realpathSync(fileURLToPath(import.meta.url)) === invokedPath) main();
