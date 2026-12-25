// The decision and payment sides of /compare, and the words both languages must share.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { headline, paymentState, readSide, rpcFor } from "./after.ts";
import { AFTER_TEXT } from "./after-text.ts";
import { DEV_TEXT } from "./dev-text.ts";
import { EXAMPLES } from "./docs.ts";
import { DEVNET, MAINNET, MAINNET_BROWSER_RPC, NETWORKS } from "./chain.ts";
import type { Comparison } from "nirium-solana/ledger";

const load = (n: string) => JSON.parse(readFileSync(new URL(`../../../evidence/2026-12-23/solana-devnet-${n}.json`, import.meta.url), "utf8"));
const deny = load("price-deny"), paid = load("price-payment");
const problem = async (text: string, side: "decision" | "payment") => ((r) => ("problem" in r ? r.problem : "ok"))(await readSide(text, side));

test("each box takes its own receipt and says what is wrong with anything else", async () => {
  assert.equal(await problem(JSON.stringify(deny), "decision"), "ok");
  assert.equal(await problem(JSON.stringify(paid), "payment"), "ok");
  assert.equal(await problem(JSON.stringify(paid), "decision"), "swapped");
  assert.equal(await problem(JSON.stringify(deny), "payment"), "swapped");
  assert.equal(await problem(" ", "payment"), "empty");
  assert.equal(await problem("{ not json", "payment"), "unreadable");
  assert.equal(await problem(paid.record.payment.tx, "payment"), "unreadable");
  assert.equal(await problem(JSON.stringify(paid).replace('"amount":', '"amount":"1","amount":'), "payment"), "unreadable");
  const { record, ...hashOnly } = deny;
  assert.equal(await problem(JSON.stringify(hashOnly), "decision"), "hash-only");
  assert.equal(await problem(JSON.stringify({ ...hashOnly, network: "eip155:43113" }), "decision"), "foreign");
});

test("mainnet asks a node that answers browsers, or the visitor's own; devnet never uses theirs", () => {
  assert.equal(rpcFor(MAINNET), MAINNET_BROWSER_RPC);
  assert.equal(rpcFor(MAINNET, "https://mine.example"), "https://mine.example");
  assert.equal(rpcFor(DEVNET, "https://mine.example"), NETWORKS[DEVNET].rpc);
});

test("a payment nobody could read on Solana is unread; an altered one is invalid", () => {
  const answer = (ok: boolean, read: boolean, more: object[] = []) => ({ payment: { ok, checks: ok ? [] : [{ name: "tx found and finalized", ok: false, detail: "", ...(read ? {} : { unknown: "missing" }) }, ...more] }, tx: { read } }) as unknown as Comparison;
  assert.equal(paymentState(paid, answer(true, true)), "valid");
  assert.equal(paymentState(paid, answer(false, false)), "unread");
  assert.equal(paymentState(paid, answer(false, true)), "invalid");
  const altered = structuredClone(paid);
  altered.record.payment.amount = "1";
  assert.equal(paymentState(altered, answer(false, false)), "invalid");
  // The transaction was read and it failed on chain: that is an answer, not a silence.
  assert.equal(paymentState(paid, answer(false, false, [{ name: "tx meta.err == null", ok: false, detail: "" }])), "invalid");
  // The transfer was read and only the registry of the second signature did not answer.
  assert.equal(paymentState(paid, { payment: { ok: false, checks: [{ name: "pq: key registered by payment.from before the payment", ok: false, detail: "", unknown: "rpc" }] }, tx: { read: true } } as unknown as Comparison), "unread");
});

test("a receipt that does not check out comes before anything it states", () => {
  const c = (ok: boolean, relation: string, differs: string[] = []) => ({ decision: { ok, checks: [] }, relation, differs }) as unknown as Comparison;
  assert.equal(headline(c(true, "same_attempt"), "valid"), "same_attempt");
  assert.equal(headline(c(true, "same_attempt"), "unread"), "unread");
  assert.equal(headline(c(true, "same_attempt"), "invalid"), "payment-bad");
  assert.equal(headline(c(true, "same_attempt", ["amount"]), "invalid"), "changed");
  assert.equal(headline(c(true, "same_reference", ["amount"]), "valid"), "same_reference");
  assert.equal(headline(c(true, "unrelated"), "valid"), "unrelated");
  // A decision nobody signed: "same payment" and "the policy said no" are not said.
  for (const relation of ["same_attempt", "same_reference", "unrelated"]) for (const p of ["valid", "invalid", "unread"] as const) assert.equal(headline(c(false, relation), p), "decision-bad");
});

test("both languages say the same things, and the build page only shows files the docs have", () => {
  const shape = (v: unknown): unknown => (Array.isArray(v) ? v.map(shape) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v === "string" ? (v.match(/\{\w+\}/g) ?? []).sort() : typeof v);
  assert.deepEqual(shape(AFTER_TEXT.es), shape(AFTER_TEXT.en));
  assert.deepEqual(shape(DEV_TEXT.es), shape(DEV_TEXT.en));
  for (const t of [DEV_TEXT.en, DEV_TEXT.es]) for (const j of t.jobs) assert.ok(EXAMPLES.includes(j.file));
});
