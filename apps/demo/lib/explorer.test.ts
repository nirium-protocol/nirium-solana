// Offline tests for the explorer logic. The chain answers are the recorded public devnet RPC
// answers for one of the team's self-test receipts (solana/fixtures/devnet-sdk-selftest-rpc.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classify, classifyJson, verifyReceipt, isChainCheck } from "./receipt.ts";
import { asText, readTransaction, formatToken, formatUnits, cleanRpcUrl, rpcFailureOf, DEVNET, MAINNET, NETWORKS } from "./chain.ts";

const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const recorded = read("../../../solana/fixtures/devnet-sdk-selftest-rpc.json");
const receipt = read("../../../evidence/2026-11-26/solana-devnet-sdk-binding.json");
const mainnetReceipt = read("../../../evidence/2026-11-26/solana-mainnet-binding.json");

async function withRecordedRpc<T>(fn: () => Promise<T>, answers: Record<string, (params: any[]) => unknown> = {}): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body));
    const result = method in answers ? answers[method](params) : method === "getGenesisHash" ? recorded.genesis
      : method === "getTransaction" && params[0] === recorded.tx.transaction.signatures[0] ? recorded.tx : null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try { return await fn(); } finally { globalThis.fetch = real; }
}

test("classify: the network comes from the receipt, and bad input is named", () => {
  const r = classify(JSON.stringify(receipt));
  assert.equal(r.kind, "receipt");
  assert.equal(r.kind === "receipt" ? r.network : null, DEVNET);
  const m = classify(JSON.stringify(mainnetReceipt));
  assert.equal(m.kind === "receipt" ? m.network : null, MAINNET);
  assert.deepEqual(classify(`  ${receipt.record.payment.tx}\n`), { kind: "signature", signature: receipt.record.payment.tx });
  assert.deepEqual(classify("{ not json"), { kind: "invalid", reason: "not-json" });
  assert.deepEqual(classify('{"a":1}'), { kind: "invalid", reason: "not-a-receipt" });
  assert.deepEqual(classify('{"record":{"payment":{"network":"solana:unknown"}}}'), { kind: "invalid", reason: "unknown-network" });
  assert.deepEqual(classify("0x1234"), { kind: "invalid", reason: "unrecognized" });
  for (const network of ["constructor", "__proto__", "toString"]) {
    assert.deepEqual(classify(JSON.stringify({ record: { payment: { network } } })), { kind: "invalid", reason: "unknown-network" });
    assert.deepEqual(classify(JSON.stringify({ version: "nirium-decision-v1", network })), { kind: "invalid", reason: "unknown-network" });
  }
});

test("a file that two programs could read differently is refused before any verdict", () => {
  const text = JSON.stringify(receipt);
  const twoAmounts = text.replace('"amount":"10000"', '"amount":"990000","amount":"10000"');
  assert.notEqual(twoAmounts, text);
  assert.deepEqual(JSON.parse(twoAmounts), receipt);
  assert.deepEqual(classify(twoAmounts), { kind: "invalid", reason: "two-readings" });
  assert.deepEqual(classifyJson(twoAmounts), { kind: "invalid", reason: "two-readings" });
  assert.deepEqual(classify(text.replace('"decimals":6', '"decimals":1e999')), { kind: "invalid", reason: "two-readings" });
  assert.equal(classifyJson(text).kind, "receipt");
  for (const other of ["null", "[]", "7", '"text"']) assert.deepEqual(classifyJson(other), { kind: "invalid", reason: "not-a-receipt" });
});

test("a decision is checked on the network it names, not on one written elsewhere in it", () => {
  const c = classify(JSON.stringify({ version: "nirium-decision-v1", network: DEVNET, record: { payment: { network: MAINNET } } }));
  assert.equal(c.kind === "decision" ? c.network : null, DEVNET);
  assert.deepEqual(classify(JSON.stringify({ version: "nirium-decision-v1", network: [DEVNET] })), { kind: "invalid", reason: "unknown-network" });
});

test("an amount is shown as USDC only for Circle's mint on that network, whatever decimals a file states", () => {
  const usdc = NETWORKS[DEVNET].usdc;
  assert.equal(formatToken("10000", usdc, DEVNET), "0.01 USDC");
  assert.equal(formatToken("10000", usdc, MAINNET), `10000 (base units) ${usdc.slice(0, 6)}…${usdc.slice(-6)}`);
  assert.equal(formatToken("10000", undefined, "solana:other"), "10000 (base units) ");
  for (const decimals of [1e9, -1, 1.5, "6" as unknown as number]) assert.equal(formatUnits("10000", decimals), "10000");
  assert.equal(formatToken({ a: 1 }, ["x"], DEVNET), '{"a":1} (base units) ["x"]');
  assert.deepEqual([undefined, null, "a", 7, { b: 2 }].map(asText), ["", "", "a", "7", '{"b":2}']);
});

test("a real devnet receipt is VALID with the shared verifier, checks split receipt / chain", async () => {
  const v = await withRecordedRpc(() => verifyReceipt(receipt, DEVNET, null));
  assert.equal(v.status, "valid");
  if (v.status !== "valid") return;
  assert.equal(v.checks.length, 27);
  assert.ok(v.checks.some((c) => isChainCheck(c.name)) && v.checks.some((c) => !isChainCheck(c.name)));
  assert.equal(isChainCheck("content_sha256 == sha256(canonical(record))"), false);
  assert.equal(isChainCheck("Memo text == x402.nonce"), true);
});

test("an altered amount is INVALID, not a transport problem", async () => {
  const d = structuredClone(receipt);
  d.record.payment.amount = "10001";
  const v = await withRecordedRpc(() => verifyReceipt(d, DEVNET, null));
  assert.equal(v.status, "invalid");
});

test("could not check is not false: not final, not in this node, a silent node; and what fails stays invalid", async () => {
  const state = async (answers: Record<string, (params: any[]) => unknown>, doc = receipt) => {
    const v = await withRecordedRpc(() => verifyReceipt(doc, DEVNET, null), answers);
    return "failure" in v ? `${v.status}: ${v.failure}` : v.status;
  };
  const silent = () => { throw new TypeError("fetch failed"); };
  assert.equal(await state({ getTransaction: ([, o]) => (o.commitment === "confirmed" ? recorded.tx : null) }), "incomplete: pending");
  assert.equal(await state({ getTransaction: () => null, getFirstAvailableBlock: () => 9 }), "incomplete: missing");
  assert.equal(await state({ getTransaction: () => null, getFirstAvailableBlock: () => 0 }), "invalid");
  assert.equal(await state({ getTransaction: silent }), "incomplete: unreachable");
  assert.equal(await state({ getGenesisHash: silent }), "rpc-error: unreachable");
  // The words of a file are not the words of the node, and a silent node does not hide a bad signature.
  for (const words of ["RPC error HTTP 429 (transport, not a verdict on the binding)", "Failed to fetch"]) {
    const forged = structuredClone(receipt);
    forged.agent.statement = words;
    assert.equal(await state({}, forged), "invalid", words);
    assert.equal(await state({ getTransaction: silent }, forged), "invalid", words);
    assert.equal(await state({ getGenesisHash: silent }, forged), "invalid", words);
    forged.record.payment.locator.index = words;
    assert.equal(await state({ getGenesisHash: silent }, forged), "bad-input", words);
  }
});

test("mainnet without the visitor's RPC asks for one and makes no request", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (() => { throw new Error("no request expected"); }) as typeof fetch;
  try { assert.deepEqual(await verifyReceipt(mainnetReceipt, MAINNET, null), { status: "needs-rpc" }); }
  finally { globalThis.fetch = real; }
});

test("an RPC that refuses browsers is reported as blocked, not as an invalid receipt", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"jsonrpc":"2.0","error":{"code":403,"message":"Access forbidden"},"id":1}', { status: 403 })) as typeof fetch;
  try { assert.deepEqual(await verifyReceipt(mainnetReceipt, MAINNET, "https://rpc.example"), { status: "rpc-error", failure: "blocked" }); }
  finally { globalThis.fetch = real; }
});

test("what the chain alone shows: one USDC transfer, the payer, the payTo and the Memo", () => {
  const v = readTransaction(recorded.tx, DEVNET, recorded.tx.transaction.signatures[0]);
  assert.equal(v.failed, false);
  assert.deepEqual(v.memos, [receipt.record.payment.x402.nonce]);
  assert.equal(v.transfers.length, 1);
  const [x] = v.transfers;
  assert.equal(x.index, "2");
  assert.equal(x.from, receipt.record.payment.from);
  assert.equal(x.to, receipt.record.payment.to);
  assert.equal(x.amount, "10000");
  assert.equal(x.usdc, true);
  assert.equal(formatUnits(x.amount, x.decimals), "0.01");
});

test("helpers: units, RPC URLs and transport errors", () => {
  assert.equal(formatUnits("1", 6), "0.000001");
  assert.equal(formatUnits("1500000", 6), "1.5");
  assert.equal(formatUnits("7", null), "7");
  assert.equal(cleanRpcUrl("https://rpc.example/x"), "https://rpc.example/x");
  assert.equal(cleanRpcUrl("http://localhost:8899"), "http://localhost:8899/");
  assert.equal(cleanRpcUrl("http://rpc.example"), null);
  assert.equal(cleanRpcUrl("javascript:alert(1)"), null);
  assert.equal(rpcFailureOf(new Error("getGenesisHash: RPC error HTTP 429 (transport, not a verdict on the binding)")), "rate-limited");
  assert.equal(rpcFailureOf(new Error("missing record.payment")), null);
});

test("a decision receipt is recognized and checked by hash and payer signature", async () => {
  const { verifyDecision } = await import("nirium-solana/decision");
  for (const name of ["deny", "wait"]) {
    const doc = read(`../../../evidence/2026-11-27/solana-devnet-decision-${name}.json`);
    const c = classify(JSON.stringify(doc));
    assert.equal(c.kind, "decision");
    assert.equal((await verifyDecision(doc)).ok, true, name);
    const edited = structuredClone(doc);
    edited.record.decision.outcome = "ALLOWED";
    assert.equal((await verifyDecision(edited)).ok, false, `${name} edited`);
  }
});
