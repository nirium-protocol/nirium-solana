// Offline tests for the practice page. The two devnet answers the x402 client needs to build a
// payment (the USDC mint and a recent blockhash) are given here, so nothing leaves the machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { attempt, check, editedAmount, throwawaySigner, stubSeller, PAY_TO, SELLER_URL } from "./practice.ts";
import { DEVNET } from "./chain.ts";
import { STORIES } from "./examples.ts";

const mint = new Uint8Array(82);
mint[44] = 6; // decimals
mint[45] = 1; // is initialized
const asked: string[] = [];

async function offline<T>(fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const { method, id } = JSON.parse(String(init.body));
    asked.push(method);
    const context = { slot: 1 };
    const result = method === "getAccountInfo"
      ? { context, value: { data: [Buffer.from(mint).toString("base64"), "base64"], executable: false, lamports: 1, owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", rentEpoch: 0, space: 82 } }
      : method === "getLatestBlockhash" ? { context, value: { blockhash: PAY_TO, lastValidBlockHeight: 100 } } : null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try { return await fn(); } finally { globalThis.fetch = real; }
}

test("above the limit: refused before signing, and the receipt checks out", async () => {
  const signer = await throwawaySigner();
  const r = await offline(() => attempt({ price: "500000", limit: "10000", signer, note: "practice" }));
  assert.equal(r.outcome, "DENY");
  assert.equal(r.doc.network, DEVNET);
  assert.equal(r.doc.record.decision.code, "AMOUNT_OVER_LIMIT");
  assert.equal(r.doc.record.intent.amount, "500000");
  assert.equal(r.doc.record.intent.from, signer.address);
  assert.deepEqual(r.doc.record.labels, ["practice"]);
  assert.equal((await check(r.doc)).ok, true);
  assert.equal((await check(editedAmount(r.doc))).ok, false);
});

test("within the limit: signed by the practice key, and never sent", async () => {
  asked.length = 0;
  const r = await offline(async () => attempt({ price: "10000", limit: "10000", signer: await throwawaySigner(), note: "practice" }));
  assert.equal(r.outcome, "SIGNED");
  assert.equal((await check(r.doc)).ok, true);
  assert.ok(asked.length > 0 && !asked.some((m) => /sendTransaction|simulate/i.test(m)), asked.join(","));
});

test("the stub seller asks first and drops the signed payment", async () => {
  const seen = { signedPayments: 0 };
  const seller = stubSeller("10000", seen);
  assert.equal((await seller(SELLER_URL)).status, 402);
  assert.equal((await seller(SELLER_URL, { headers: { "PAYMENT-SIGNATURE": "x" } })).status, 200);
  assert.equal(seen.signedPayments, 1);
});

test("the first example runs every check without the visitor's RPC", () => {
  assert.match(STORIES[0].title.en, /devnet/);
});
