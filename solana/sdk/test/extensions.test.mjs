// Receipt extensions end to end (docs/receipt-extensions-v1.md): the producers (bindReceipt,
// decisionRecord, the rules policy) and the I/O of the payout-proof check, offline.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { generateKeyPairSigner, getAddressDecoder, getBase58Decoder } from "@solana/kit";
import {
  bindReceipt, verifyReceipt, verifyReceiptDocument, sellerReceiptOf, createRulesPolicy,
  decisionRecord, bindDecision, verifyDecision, DEVNET,
} from "../index.mjs";
import { checkPayToProof, dohResolver, fetchPayToFile, normalizeTxtData, payToProofMessage } from "../../policy/payto-proof.mjs";
import { contentSha256 } from "../../verify-svm-core.mjs";

async function listen(s) { await new Promise((r) => s.listen(0, "127.0.0.1", r)); return `http://127.0.0.1:${s.address().port}`; }
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

// A local RPC answering from the recorded devnet self-test transaction (fixtures/).
const recorded = JSON.parse(readFileSync(new URL("../../fixtures/devnet-sdk-selftest-rpc.json", import.meta.url), "utf8"));
async function recordedRpc() {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const { method, params } = JSON.parse(body);
      const result = method === "getGenesisHash" ? recorded.genesis
        : method === "getTransaction" && params[0] === recorded.tx.transaction.signatures[0] ? recorded.tx : null;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
    });
  });
  return { server, url: await listen(server) };
}

test("bindReceipt binds attempt, the seller's receipt and the response; the verifier checks each", async () => {
  const { server, url } = await recordedRpc();
  try {
    const tx = recorded.tx.transaction.signatures[0];
    const resource = "https://seller.example/v1/market";
    const base = await bindReceipt({ tx, network: DEVNET, ref: "order-1", resource, rpcUrl: url });
    const p = base.record.payment;
    assert.match(p.attempt, /^[0-9a-f]{64}$/);

    const payload = { version: 1, network: DEVNET, resourceUrl: resource, payer: p.from, issuedAt: 1765843200, transaction: tx };
    const jws = { format: "jws", signature: `${b64url({ alg: "EdDSA", kid: "did:web:seller.example#k" })}.${b64url(payload)}.sig` };
    const body = new TextEncoder().encode('{"price":1}');
    const doc = await bindReceipt({ tx, network: DEVNET, ref: "order-1", resource, rpcUrl: url, sellerReceipt: jws, responseBody: body });
    assert.deepEqual(doc.record.seller, { format: "jws", sha256: contentSha256(jws) });
    assert.match(doc.record.response.sha256, /^[0-9a-f]{64}$/);
    assert.equal(doc.record.payment.attempt, p.attempt);

    const full = await verifyReceipt(doc, { requireSignature: false, rpcUrl: url, sellerReceipt: jws, responseBody: body });
    assert.equal(full.ok, true, JSON.stringify(full.checks.filter((c) => !c.ok)));
    assert.equal(verifyReceiptDocument(doc, { requireSignature: false, sellerReceipt: jws, responseBody: body }).ok, true);
    // Wrong body, or another seller receipt: INVALID.
    assert.equal(verifyReceiptDocument(doc, { requireSignature: false, sellerReceipt: jws, responseBody: "x" }).ok, false);
    assert.equal(verifyReceiptDocument(doc, { requireSignature: false, sellerReceipt: { ...jws, signature: jws.signature + "x" } }).ok, false);

    // A seller receipt for another payer, another transaction, or another resource is refused when binding.
    const other = (o) => ({ format: "eip712", payload: { ...payload, ...o }, signature: "0x00" });
    await assert.rejects(bindReceipt({ tx, network: DEVNET, ref: "o", resource, rpcUrl: url, sellerReceipt: other({ payer: "x" }) }), /does not match this payment/);
    await assert.rejects(bindReceipt({ tx, network: DEVNET, ref: "o", resource, rpcUrl: url, sellerReceipt: other({ transaction: "y" }) }), /does not match this payment/);
    await assert.rejects(bindReceipt({ tx, network: DEVNET, ref: "o", resource, rpcUrl: url, sellerReceipt: other({ resourceUrl: "https://z" }) }), /does not match this payment/);
    await assert.rejects(bindReceipt({ tx, network: DEVNET, ref: "o", mode: "direct", rpcUrl: url, sellerReceipt: jws }), /x402 receipts only/);
    await assert.rejects(bindReceipt({ tx, network: DEVNET, ref: "o", resource, rpcUrl: url, sellerReceipt: { format: "jws", signature: "a.b" } }), /compact JWS/);
    await assert.rejects(bindReceipt({ tx, network: DEVNET, ref: "o", resource, rpcUrl: url, responseBody: 42 }), /responseBody must be/);

    // Without a resource there is no attempt; direct receipts never have one.
    const noRes = await bindReceipt({ tx, network: DEVNET, ref: "o", rpcUrl: url });
    assert.equal(noRes.record.payment.attempt, undefined);
  } finally { server.close(); }
});

test("sellerReceiptOf reads the Offer and Receipt receipt from PAYMENT-RESPONSE", () => {
  const receipt = { format: "jws", signature: "h.p.s" };
  const settle = { success: true, transaction: "t", network: DEVNET, payer: "p", extensions: { "offer-receipt": { info: { receipt } } } };
  const res = new Response("{}", { headers: { "PAYMENT-RESPONSE": Buffer.from(JSON.stringify(settle)).toString("base64") } });
  assert.deepEqual(sellerReceiptOf(res), receipt);
  const none = new Response("{}", { headers: { "PAYMENT-RESPONSE": Buffer.from(JSON.stringify({ ...settle, extensions: {} })).toString("base64") } });
  assert.equal(sellerReceiptOf(none), undefined);
  assert.equal(sellerReceiptOf(new Response("{}")), undefined);
});

// ---- Payout proofs ---------------------------------------------------------------------------

const evmKey = secp256k1.utils.randomSecretKey();
const evmAddr = "0x" + bytesToHex(keccak_256(secp256k1.getPublicKey(evmKey, false).subarray(1)).subarray(12));
function personalSign(message, key) {
  const m = utf8ToBytes(message);
  const h = keccak_256(new Uint8Array([...utf8ToBytes(`\x19Ethereum Signed Message:\n${m.length}`), ...m]));
  const sig = secp256k1.sign(h, key, { prehash: false, format: "recovered" });
  return "0x" + bytesToHex(sig.subarray(1)) + (sig[0] + 27).toString(16);
}

// A fake network: DoH answers and well-known files by URL.
function fakeNet({ txt = {}, files = {}, status = {} } = {}) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), redirect: init.redirect });
    const u = new URL(url);
    if (u.hostname === "cloudflare-dns.com") {
      const name = u.searchParams.get("name");
      if (status[name] !== undefined) return Response.json({ Status: status[name], Answer: status[name] === 3 && txt[name] === "cname" ? [{ type: 5, data: "gone.example." }] : [] });
      return Response.json({ Status: 0, Answer: (txt[name] ?? []).map((data) => ({ name, type: 16, data })) });
    }
    const file = files[`${u.host}${u.pathname}`];
    if (file === undefined) return new Response("not found", { status: 404 });
    if (typeof file === "number") return new Response("", { status: file, headers: file < 400 ? { location: "https://elsewhere.example/" } : {} });
    return new Response(typeof file === "string" ? file : JSON.stringify(file), { status: 200 });
  };
  return { fetch: f, calls };
}
const SOL = (await generateKeyPairSigner()).address;
const ATTACKER = (await generateKeyPairSigner()).address;
const URL_PAID = "https://seller.example/v1/market";
const NOW = () => Date.parse("2026-12-16T18:00:00Z");

test("payout proofs: DNS decides, the file is the fallback, absent never blocks", async () => {
  const dnsName = "_x402-payto.seller.example";
  const wk = "seller.example/.well-known/x402-payto.json";
  const q = (payTo, net) => checkPayToProof({ url: URL_PAID, payTo, network: DEVNET }, { ...net, now: NOW });

  // Nothing published: absent.
  let n = fakeNet();
  assert.equal((await q(SOL, n)).outcome, "absent");

  // DNS lists the payTo, the record split in two quoted character strings: verified.
  n = fakeNet({ txt: { [dnsName]: [`"v=x402payto1; a=${SOL.slice(0, 10)}" "${SOL.slice(10)}; n=solana"`] } });
  let r = await q(SOL, n);
  assert.equal(r.outcome, "verified");
  assert.equal(r.source, "dns");
  assert.equal(r.signature, "none");

  // DNS lists another Solana address: mismatch, even if the file (which an attacker could rewrite) lists the payTo.
  n = fakeNet({ txt: { [dnsName]: [`v=x402payto1; a=${SOL}; n=solana`] }, files: { [wk]: { version: 1, domain: "seller.example", payTo: [ATTACKER] } } });
  r = await q(ATTACKER, n);
  assert.equal(r.outcome, "mismatch");
  assert.equal(r.source, "dns");

  // Only EVM proofs: a Solana payTo reads absent, not mismatch.
  n = fakeNet({ txt: { [dnsName]: [`v=x402payto1; a=${evmAddr}`] } });
  assert.equal((await q(ATTACKER, n)).outcome, "absent");

  // No DNS: the file decides. Redirects are not followed; a 5xx is unchecked; a too large file is malformed.
  n = fakeNet({ files: { [wk]: { version: 1, domain: "seller.example", payTo: [{ address: SOL, network: DEVNET }] } } });
  r = await q(ATTACKER, n);
  assert.equal(r.outcome, "mismatch");
  assert.equal(r.source, "site");
  assert.ok(n.calls.some((c) => c.url.endsWith("/.well-known/x402-payto.json") && c.redirect === "manual"));
  assert.equal((await q(SOL, fakeNet({ files: { [wk]: 302 } }))).outcome, "absent");
  assert.equal((await q(SOL, fakeNet({ files: { [wk]: 503 } }))).outcome, "unchecked");
  assert.equal((await q(SOL, fakeNet({ files: { [wk]: "x".repeat(70_000) } }))).outcome, "malformed");
  assert.equal((await q(SOL, fakeNet({ files: { [wk]: { version: 1, domain: "other.example", payTo: [SOL] } } }))).outcome, "malformed");

  // DNS that cannot be read is unchecked, and the file never stands in for it.
  n = fakeNet({ status: { [dnsName]: 2 }, files: { [wk]: { version: 1, domain: "seller.example", payTo: [SOL] } } });
  assert.equal((await q(ATTACKER, n)).outcome, "unchecked");
  assert.equal((await q(ATTACKER, fakeNet({ status: { [dnsName]: 3 }, txt: { [dnsName]: "cname" } }))).outcome, "unchecked");
  assert.equal((await q(ATTACKER, fakeNet({ status: { [dnsName]: 3 } }))).outcome, "absent");

  // Only https URLs are checked.
  assert.equal((await checkPayToProof({ url: "http://seller.example/x", payTo: SOL, network: DEVNET }, { fetch: fakeNet().fetch })).outcome, "unchecked");
});

test("payout proofs: signatures are checked and reported, never change the outcome", async () => {
  const dnsName = "_x402-payto.seller.example";
  const seed = new Uint8Array(32).fill(7);
  const solKey = getAddressDecoder().decode(ed25519.getPublicKey(seed));
  const solSig = getBase58Decoder().decode(ed25519.sign(utf8ToBytes(payToProofMessage("seller.example", solKey, "2026-12-01")), seed));
  const q = (payTo, network, txt) => checkPayToProof({ url: URL_PAID, payTo, network }, { fetch: fakeNet({ txt: { [dnsName]: txt } }).fetch, now: NOW });

  let r = await q(solKey, DEVNET, [`v=x402payto1; a=${solKey}; n=solana; d=2026-12-01; s=${solSig}`]);
  assert.deepEqual([r.outcome, r.signature, r.level], ["verified", "valid", "dns_signed"]);
  r = await q(solKey, DEVNET, [`v=x402payto1; a=${solKey}; n=solana; d=2026-12-02; s=${solSig}`]);
  assert.deepEqual([r.outcome, r.signature], ["verified", "invalid"]);

  const evmSig = personalSign(payToProofMessage("seller.example", evmAddr, "2026-12-01"), evmKey);
  r = await q(evmAddr, "eip155:8453", [`v=x402payto1; a=${evmAddr}; d=2026-12-01; s=${evmSig}`]);
  assert.deepEqual([r.outcome, r.signature], ["verified", "valid"]);
  r = await q(evmAddr, "eip155:8453", [`v=x402payto1; a=${evmAddr}; d=2027-01-01; s=${evmSig}`]);
  assert.deepEqual([r.outcome, r.signature], ["verified", "invalid"], "Issued more than a day in the future");
});

test("normalizeTxtData and the DoH resolver handle both ways resolvers print TXT data", async () => {
  assert.equal(normalizeTxtData('"v=x402payto1; a=ab" "cd"'), "v=x402payto1; a=abcd");
  assert.equal(normalizeTxtData('"a\\"b\\\\c\\059d"'), 'a"b\\c;d');
  assert.equal(normalizeTxtData("v=x402payto1; a=abcd"), "v=x402payto1; a=abcd");
  const r = await dohResolver({ fetch: async () => { throw new Error("offline"); } })("_x402-payto.a.example");
  assert.equal(r.status, "error");
  const f = await fetchPayToFile("https://a.example", { fetch: async () => { throw new Error("offline"); } });
  assert.equal(f.status, "error");
});

test("rules policy: a payout-proof mismatch is DENY PAYTO_MISMATCH with evidence, and its decision receipt verifies", async () => {
  const payer = await generateKeyPairSigner();
  const net = fakeNet({ txt: { "_x402-payto.seller.example": [`v=x402payto1; a=${SOL}; n=solana`] } });
  const policy = createRulesPolicy({ maxAmount: "20000", approvalAbove: "5000", payToProof: { fetch: net.fetch }, now: NOW });
  const ctx = (to, amount = "1000") => ({
    url: URL_PAID, method: "GET", contextHash: "c".repeat(64), requirements: { network: DEVNET },
    authorization: { amount, mint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", decimals: 6, from: String(payer.address), to, memo: "n-1", payloadHash: "d".repeat(64), feePayer: "f" },
  });

  const deny = await policy.evaluate(ctx(ATTACKER));
  assert.equal(deny.decision, "DENY");
  assert.equal(deny.code, "PAYTO_MISMATCH");
  assert.deepEqual(deny.evidence, { check: "x402payto1", fetchedAt: "2026-12-16T18:00:00.000Z", host: "seller.example", source: "dns" });
  const rec = { outcome: "DENY", context: ctx(ATTACKER), decision: deny };
  const record = decisionRecord(rec, { ref: "order-9" });
  assert.equal(record.decision.code, "PAYTO_MISMATCH");
  const { doc } = await bindDecision(rec, { signer: payer, ref: "order-9" });
  const v = await verifyDecision(doc);
  assert.equal(v.ok, true, JSON.stringify(v.checks.filter((c) => !c.ok)));

  // The payTo the seller proves passes this rule; the amount rule still applies after it.
  assert.equal((await policy.evaluate(ctx(SOL))).decision, "ALLOW");
  const wait = await policy.evaluate(ctx(SOL, "10000"));
  assert.deepEqual([wait.decision, wait.code, wait.payToProof.outcome], ["WAIT", "NEEDS_APPROVAL", "verified"]);
  // Off by default: no lookups at all.
  const calls = net.calls.length;
  await createRulesPolicy({ maxAmount: "20000" }).evaluate(ctx(ATTACKER));
  assert.equal(net.calls.length, calls);

  // A producer cannot write a code that contradicts the outcome.
  assert.throws(() => decisionRecord({ ...rec, decision: { ...deny, code: "NEEDS_APPROVAL" } }), /does not go with outcome DENY/);
  assert.throws(() => decisionRecord({ ...rec, decision: { ...deny, evidence: undefined } }), /needs decision.evidence/);
});
