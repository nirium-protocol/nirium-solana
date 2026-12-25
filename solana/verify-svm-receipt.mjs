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
// 0 = every check passed, 1 = at least one failed, 2 = bad input, 3 = nothing failed but the chain could
// not be read in full (or the payment is not finalized yet), and --ledger could not know. --ledger answers
// 0 for observed AND for not_observed: read the LEDGER line, or "status" with --json.

import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseReceiptJson, verifyBinding, verifyBindingDocument } from "./verify-svm-core.mjs";
import { verifyDecision } from "./sdk/decision.mjs";
import { checkDecisionOnLedger, compareReceipts } from "./sdk/ledger.mjs";

export * from "./verify-svm-core.mjs";

// Everything printed goes through here. Receipts and Memos are written by strangers: a line break, a
// terminal code or a right-to-left mark in one of their values could draw a line this program never said.
const escaped = (s) => s.replace(/[^\P{C}\n]|[\u2028\u2029]/gu, (c) => c.split("").map((u) => `\\u${u.charCodeAt(0).toString(16).padStart(4, "0")}`).join(""));
const say = (line, print = console.log) => print(escaped(String(line)).replaceAll("\n", "\\n"));
const sayJson = (value) => console.log(escaped(JSON.stringify(value, null, 2)));
const stop = (line) => { say(line, console.error); process.exit(2); };

const sayChecks = (checks) => { for (const c of checks) say(`${c.ok ? "PASS" : c.unknown ? "UNKNOWN" : "FAIL"}  ${c.name}${c.detail ? "  [" + c.detail + "]" : ""}`); };
/** 0 when every check passed, 1 when one failed, 3 when the only ones that did not pass are those the chain did not answer. */
const exitOf = (res) => (res.ok ? 0 : res.checks.every((c) => c.ok || c.unknown) ? 3 : 1);
const WORD = { 0: "VALID", 1: "INVALID", 3: "NOT CHECKED" };
/** Runs a check of `doc` against the chain. A receipt that reads well only makes it throw when the node does not answer. */
async function onChain(doc, run) {
  try { return await run(); } catch (e) {
    let readsWell = false;
    try { readsWell = verifyBindingDocument(doc).checks[0].name !== "document is well-formed"; } catch {}
    if (!readsWell) throw e;
    say(`RESULT: NOT CHECKED (the node did not answer: ${e.message})`, console.error);
    process.exit(3);
  }
}

async function decisionMain(doc, { args, valueOf, rpc }) {
  const json = args.includes("--json");
  const out = { receipt: await verifyDecision(doc) };
  if (!json) sayChecks(out.receipt.checks);
  if (!json) say(out.receipt.ok ? `RESULT: VALID${doc.record ? "" : " (only the hash is here: what was decided was not checked)"}` : "RESULT: INVALID");
  const ok = out.receipt.ok;
  let code = ok ? 0 : 1;
  if (ok && args.includes("--ledger")) {
    out.ledger = await checkDecisionOnLedger(doc, { rpc, since: valueOf("--since") });
    const l = out.ledger;
    if (!json) {
      say(`LEDGER: ${l.status}${l.reason ? ` (${l.reason}: ${l.detail ?? ""})` : ""}${l.payment ? `  tx=${l.payment.tx} time=${l.payment.time}` : ""}`);
      say(`  read: finalized slots ${l.range.fromSlot} to ${l.range.toSlot} (${l.range.fromTime} to ${l.range.toTime}), ${l.read.signatures} transactions of ${l.read.accounts.join(" and ")}`);
      for (const x of l.related) say(`  similar, not the same (${x.differs.join(", ")}): tx=${x.tx} amount=${x.amount} memo=${JSON.stringify(x.memo)}`);
      for (const x of l.failed) say(`  failed on chain, no money moved: tx=${x.tx}`);
    }
  }
  if (ok && valueOf("--compare")) {
    const payment = parseReceiptJson(readFileSync(valueOf("--compare"), "utf8"));
    out.compare = await onChain(payment, () => compareReceipts(doc, payment, { rpc }));
    code = exitOf(out.compare.payment);
    if (!json) {
      say(`COMPARE: ${out.compare.relation}, differs: ${out.compare.differs.join(", ") || "nothing"}${out.compare.tx.read ? "" : " (the transaction could not be read)"}`);
      for (const r of out.compare.rows) say(`  ${r.equal === null ? "    " : r.equal ? "same" : "DIFF"}  ${r.field}: authorized=${r.authorized} receipt=${r.receipt} chain=${r.chain ?? "(not on chain)"}`);
      say(`  payment receipt: ${WORD[code]}`);
    }
  }
  if (json) sayJson(out);
  return code || (out.ledger?.status === "unknown" ? 3 : 0);
}

async function main() {
  const args = process.argv.slice(2);
  const valueFlags = ["--rpc", "--seller-receipt", "--response-body", "--since", "--compare"];
  const valueOf = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const isValue = (i) => valueFlags.some((f) => args[i - 1] === f);
  const file = args.find((a, i) => !a.startsWith("--") && !isValue(i));
  if (!file) { console.error("usage: node verify-svm-receipt.mjs <binding.json> [--no-sig] [--require-pq] [--rpc url] [--seller-receipt seller.json] [--response-body file] [--json]\n       node verify-svm-receipt.mjs <decision.json> [--ledger [--since date]] [--compare payment.json] [--rpc url] [--json]"); process.exit(2); }
  let doc;
  try { doc = parseReceiptJson(readFileSync(file, "utf8")); } catch (e) { stop(`bad binding file: ${e.message}`); }
  const isDecision = doc?.version === "nirium-decision-v1";
  // An option that would be ignored must not look like a check that passed.
  const allowed = ["--json", "--rpc", ...(isDecision ? ["--ledger", "--since", "--compare"] : ["--no-sig", "--require-pq", "--seller-receipt", "--response-body"])];
  const wrong = args.find((a, i) => a.startsWith("--") && !isValue(i) && (!allowed.includes(a) || (valueFlags.includes(a) && (valueOf(a) ?? "--").startsWith("--"))));
  if (wrong) stop(`${wrong}: not an option for this kind of receipt, or its value is missing`);
  const opts = { requireSig: !args.includes("--no-sig"), requirePq: args.includes("--require-pq"), rpc: valueOf("--rpc") };
  try {
    if (valueOf("--seller-receipt")) opts.sellerReceipt = parseReceiptJson(readFileSync(valueOf("--seller-receipt"), "utf8"));
    if (valueOf("--response-body")) opts.responseBody = new Uint8Array(readFileSync(valueOf("--response-body")));
  } catch (e) { stop(`bad --seller-receipt or --response-body file: ${e.message}`); }
  let res;
  try {
    if (isDecision) process.exit(await decisionMain(doc, { args, valueOf, rpc: opts.rpc }));
    res = await onChain(doc, () => verifyBinding(doc, opts));
  } catch (e) { stop(`bad input: ${e.message}`); }
  const code = exitOf(res);
  if (args.includes("--json")) sayJson(res);
  else {
    sayChecks(res.checks);
    say(`RESULT: ${WORD[code]}${code === 0 && !opts.requireSig ? " (the payer's signature was not checked: --no-sig)" : ""}`);
  }
  process.exit(code);
}

// Run main() when executed directly, including through the npm bin symlink: compare real paths,
// or a symlinked call would skip main() and exit 0 without checking anything.
const invokedPath = (() => { try { return realpathSync(process.argv[1]); } catch { return undefined; } })();
if (invokedPath && realpathSync(fileURLToPath(import.meta.url)) === invokedPath) main();
