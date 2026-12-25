// Offline tests for the sign page and its examples. The chain answers are the recorded devnet ones in
// solana/fixtures, with the payer's address swapped for a key made here, so the test can sign as the payer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEVNET, MAINNET, MAINNET_BROWSER_RPC, extractSignature, readTransaction } from "./chain.ts";
import { STORIES } from "./examples.ts";
import pqTampered from "../../../evidence/2026-12-16/solana-devnet-pq-tampered-signature.json" with { type: "json" };
import { DECISION_VERSION, verifyDecision } from "nirium-solana/decision";
import { edit } from "./mechanism.ts";
import { throwawaySigner } from "./practice.ts";
import { checkOffline, classify } from "./receipt.ts";
import { defaultRef, findPayment, fromFragment, signReceipt, signable, strangerReceipt, toFragment } from "./sign.ts";
import { WalletError, connect, signerOf, watchWallets, type Wallet } from "./wallets.ts";

const text = readFileSync(new URL("../../../solana/fixtures/devnet-sdk-selftest-rpc.json", import.meta.url), "utf8");
const payer = await throwawaySigner();
const recorded = JSON.parse(text.replaceAll(readTransaction(JSON.parse(text).tx, DEVNET, "x").transfers[0].from, payer.address));
const TX: string = recorded.tx.transaction.signatures[0];
const asked: { url: string; method: string }[] = [];

async function withRpc<T>(fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  asked.length = 0;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body));
    asked.push({ url, method });
    const result = url.includes("devnet") ? (method === "getGenesisHash" ? recorded.genesis : method === "getTransaction" && params[0] === TX ? recorded.tx : null) : null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try { return await fn(); } finally { globalThis.fetch = real; }
}

/** A browser wallet over a real ed25519 key. `prefix` signs other bytes, as hardware wallets do. */
function wallet(key = payer, prefix = ""): Wallet {
  const accounts = [{ address: String(key.address) }];
  return { name: "Test", accounts, features: {
    "standard:connect": { connect: async () => ({ accounts }) },
    "solana:signMessage": { signMessage: async ({ message }: { message: Uint8Array }) => {
      const signedMessage = new Uint8Array([...new TextEncoder().encode(prefix), ...message]);
      const [dict] = await key.signMessages([{ content: signedMessage, signatures: {} }]);
      return [{ signedMessage, signature: (dict as Record<string, Uint8Array>)[key.address] }];
    } },
  } };
}
const view = readTransaction(recorded.tx, DEVNET, TX);
const words = { view, transfer: view.transfers[0], ref: "", note: "Logo design", rpcUrl: "https://api.devnet.solana.com" };

test("the wallet that paid signs: the receipt is VALID and carries the visitor's words", async () => {
  const [account] = await connect(wallet());
  const { doc, verdict } = await withRpc(() => signReceipt(words, signerOf(wallet(), account)));
  assert.equal(verdict.status, "valid");
  assert.deepEqual(doc.record.purpose, { note: "Logo design", ref: view.memos[0] });
  assert.equal(doc.agent.key, payer.address);
  assert.ok(asked.every((a) => ["getTransaction", "getGenesisHash"].includes(a.method)), "only reads");
  const changed = structuredClone(doc);
  changed.record.purpose.note = "Logo design, twice";
  assert.equal(checkOffline(changed).every((c) => c.ok), false);
});

test("a stranger's signature is real and the receipt is still INVALID, only because of who signed", async () => {
  const { doc, verdict } = await withRpc(() => strangerReceipt(words));
  assert.equal(verdict.status, "invalid");
  assert.deepEqual("checks" in verdict ? verdict.checks.filter((c) => !c.ok).map((c) => c.name) : [], ["agent.key == payment.from (payer signs)"]);
  assert.notEqual(doc.agent.key, payer.address);
});

test("a wallet that signs other bytes, says no, or is another account never yields a receipt", async () => {
  const kind = (k: string) => (e: unknown) => e instanceof WalletError && e.kind === k;
  await assert.rejects(withRpc(() => signReceipt(words, signerOf(wallet(payer, "\xffsolana offchain"), { address: payer.address }))), kind("different-bytes"));
  const no = wallet();
  no.features["solana:signMessage"] = { signMessage: async () => { throw Object.assign(new Error("User rejected the request."), { code: 4001 }); } };
  await assert.rejects(withRpc(() => signReceipt(words, signerOf(no, { address: payer.address }))), kind("rejected"));
  const other = await throwawaySigner();
  await assert.rejects(withRpc(() => signReceipt(words, signerOf(wallet(other), { address: other.address }))), /is not the transfer authority/);
});

test("wallets register before or after the page, and only the ones that sign messages count", () => {
  const page = new EventTarget();
  const early = wallet(), late = wallet(), cannot: Wallet = { name: "No", accounts: [], features: { "standard:connect": {} } };
  page.addEventListener("wallet-standard:app-ready", (e) => (e as CustomEvent).detail.register(early, cannot));
  let seen: Wallet[] = [];
  const stop = watchWallets((w) => { seen = w; }, page);
  assert.deepEqual(seen, [early]);
  const announce = (w: Wallet) => page.dispatchEvent(Object.assign(new Event("wallet-standard:register-wallet"), { detail: (api: { register: (w: Wallet) => void }) => api.register(w) }));
  announce(late);
  assert.deepEqual(seen, [early, late]);
  stop();
  announce(wallet());
  assert.equal(seen.length, 2);
});

test("a payment is looked up on both networks, and a silent node is not a missing payment", async () => {
  const found = await withRpc(() => findPayment(TX, null));
  assert.equal(found.view?.network, DEVNET);
  assert.ok(asked.some((a) => a.url === MAINNET_BROWSER_RPC));
  assert.deepEqual(await withRpc(() => findPayment("1".repeat(88), null)), { view: null, failure: null });
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"error":{"code":-32602,"message":"Invalid param: WrongSize"}}')) as typeof fetch;
  try { assert.deepEqual(await findPayment("1".repeat(88), null), { view: null, failure: null }); } finally { globalThis.fetch = real; }
  globalThis.fetch = (async (url: string) => (url.includes("devnet") ? new Response('{"result":null}') : new Response("{}", { status: 403 }))) as typeof fetch;
  try { assert.deepEqual(await findPayment(TX, null), { view: null, failure: "blocked" }); } finally { globalThis.fetch = real; }
});

test("what can be signed: one top-level USDC transfer that names its coin", () => {
  const [x] = view.transfers;
  const of = (over: object, more: object = {}) => signable({ ...view, transfers: [{ ...x, ...over }], ...more }).problem;
  assert.deepEqual(signable(view), { options: [x], problem: null });
  assert.equal(of({}, { failed: true }), "failed");
  assert.equal(of({ usdc: false }), "not-usdc");
  assert.equal(of({ index: "3.1" }), "inside-program");
  assert.equal(of({ checked: false }), "older-instruction");
  assert.equal(signable({ ...view, transfers: [] }).problem, "no-transfer");
  assert.equal(signable({ ...view, transfers: [x, { ...x, index: "4" }] }).options.length, 2);
  assert.equal(defaultRef({ ...view, memos: [] }), `tx-${TX.slice(0, 12)}`);
});

test("links: a receipt survives the trip in the # and a cut link is not read; explorer links give the signature", () => {
  const doc = { note: "año, 日本 ✓", n: 1 };
  assert.deepEqual(JSON.parse(fromFragment(`#${toFragment(doc)}`)!), doc);
  assert.equal(fromFragment("#r=%%%"), null);
  assert.equal(fromFragment("#cid=Qm"), null);
  for (const u of [TX, ` ${TX} `, `https://solscan.io/tx/${TX}`, `https://explorer.solana.com/tx/${TX}?cluster=devnet`]) assert.equal(extractSignature(u), TX);
  assert.equal(extractSignature("https://solscan.io/account/abc"), null);
  assert.deepEqual(classify(`https://solscan.io/tx/${TX}`), { kind: "signature", signature: TX });
});

test("examples from evidence/: the wallet's signature holds in each, and an edit breaks it", async () => {
  for (const s of STORIES) {
    if (!s.doc) { assert.match(s.cid!, /^Qm/); continue; }
    const decision = s.doc.version === DECISION_VERSION;
    // Every check of the document passes; the one example that alters the second signature fails only there.
    const failed = (decision ? (await verifyDecision(s.doc)).checks : checkOffline(s.doc)).filter((c) => !c.ok).map((c) => c.name);
    assert.deepEqual(failed, s.doc === pqTampered ? ["pq: ML-DSA-44 signature over nirium-audit-v1:<content_sha256>"] : [], s.title.en);
    assert.notEqual(s.doc.network, MAINNET);
    if (s.edit) assert.equal(checkOffline(edit(s.doc, s.edit)).every((c) => c.ok), false, s.title.en);
  }
});
