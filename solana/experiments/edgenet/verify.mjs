// node experiments/edgenet/verify.mjs <receipt.json> [--offline] [--rpc <url>]
// Exit code: 0 = every check passed, 1 = one failed, 2 = bad input.
import { readFileSync } from "node:fs";
import { verifyOffline, verifyOnCluster } from "./edgenet.mjs";

const args = process.argv.slice(2);
const url = args.includes("--rpc") ? args[args.indexOf("--rpc") + 1] : undefined;
let doc;
try { doc = JSON.parse(readFileSync(args.find((a) => !a.startsWith("--") && a !== url), "utf8")); } catch (e) { console.error(`bad receipt file: ${e.message}`); process.exit(2); }
const show = ({ checks }) => { for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.detail ? `  [${c.detail}]` : ""}`); };
const doc1 = verifyOffline(doc);
show(doc1);
if (!doc1.ok) { console.log("RESULT: INVALID"); process.exit(1); }
if (args.includes("--offline")) { console.log("RESULT: VALID OFFLINE. The payer signed this payment and this receipt. Whether it landed was not checked."); process.exit(0); }
let cluster;
try { cluster = await verifyOnCluster(doc, url); } catch (e) { cluster = { ok: false, checks: [{ name: "Edgenet answered", ok: false, detail: e.message }] }; }
show(cluster);
console.log(cluster.ok ? "RESULT: VALID" : "RESULT: SIGNED, NOT CONFIRMED. The signatures are good, but this cluster could not confirm the payment.");
process.exit(cluster.ok ? 0 : 1);
