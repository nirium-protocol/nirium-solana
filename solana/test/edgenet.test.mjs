// The Edgenet experiment, offline: the receipt in evidence/2026-12-23 and what must break it.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { getAddressEncoder } from "@solana/kit";
import { base64ToBytes, bytesToBase64, contentSha256 } from "../verify-svm-core.mjs";
import { buildPayment, buildReceipt, parsePayment, throwawayWallet, typedSignerAddress, verifyOffline } from "../experiments/edgenet/edgenet.mjs";

const read = () => JSON.parse(readFileSync(new URL("../../evidence/2026-12-23/solana-edgenet-pq-only.json", import.meta.url), "utf8"));
const failed = (doc) => verifyOffline(doc).checks.filter((c) => !c.ok).map((c) => c.name);
const flip = (b64, at) => { const b = base64ToBytes(b64); b[at < 0 ? b.length + at : at] ^= 1; return bytesToBase64(b); };
const pay = (payer, to, extra = {}) => buildPayment({ payer, to, lamports: 1000, memo: "m", blockhash: "11111111111111111111111111111111", ...extra });
const receipt = (payer, wire) => buildReceipt({ payer, wire, network: "solana:test", note: "n", ref: "r" });

test("edgenet: the real receipt passes, and the cluster answered with the same bytes", () => {
  const doc = read();
  assert.deepEqual(failed(doc), []);
  const kept = JSON.parse(readFileSync(new URL("../../evidence/2026-12-23/solana-edgenet-pq-only.rpc.json", import.meta.url), "utf8"));
  assert.equal(kept.getTransaction.transaction[0], doc.transaction);
  assert.equal(kept.getTransaction.meta.err, null);
});

test("edgenet: edits to the receipt are caught", () => {
  for (const edit of [
    (d) => { d.record.payment.amount = "1"; },
    (d) => { d.record.purpose.note = "something else"; },
    (d) => { d.agent.signature = flip(d.agent.signature, 10); },
    (d) => { d.agent.bump -= 1; },
    (d) => { d.version = "nirium-payment-binding-v1"; },
    (d) => { d.transaction = "AAAA"; },
    (d) => { delete d.transaction; },
  ]) { const d = read(); edit(d); assert.equal(verifyOffline(d).ok, false, edit.toString()); }
});

test("edgenet: one changed byte in the payment is caught, wherever it is", () => {
  const { message } = parsePayment(base64ToBytes(read().transaction));
  for (const at of [40, message.length - 1, message.length + 1, message.length + 500, -1]) {
    const d = read(); d.transaction = flip(d.transaction, at);
    assert.equal(verifyOffline(d).ok, false, `byte ${at}`);
  }
});

test("edgenet: a payer cannot sign a receipt that says something else about its payment", () => {
  const payer = throwawayWallet(), to = throwawayWallet().address;
  const wire = pay(payer, to).wire;
  assert.deepEqual(failed(receipt(payer, wire)), []);
  // Correctly signed by the payer, about another amount: only the transaction gives it away.
  const other = receipt(payer, pay(payer, to, { lamports: 2000 }).wire);
  other.transaction = bytesToBase64(wire);
  assert.deepEqual(failed(other), ["payment.tx is the id of that transaction", "transfer amount matches"]);
});

test("edgenet: another wallet cannot sign the receipt", () => {
  const payer = throwawayWallet(), stranger = throwawayWallet();
  const doc = receipt(stranger, pay(payer, stranger.address).wire);
  assert.ok(failed(doc).includes("payment.from is the address of agent.key (no registry)"));
  assert.ok(failed(doc).includes("the same key signed the payment"));
});

test("edgenet: the signature on a payment cannot be reused as the signature on a receipt", () => {
  const d = read();
  d.agent.signature = bytesToBase64(parsePayment(base64ToBytes(d.transaction)).signature);
  assert.deepEqual(failed(d), ["ML-DSA-44 signature over the receipt"]);
});

test("edgenet: OpenSSL accepts both signatures", { skip: Number(process.versions.node.split(".")[0]) < 24 && "needs Node 24" }, () => {
  const doc = read(), tx = parsePayment(base64ToBytes(doc.transaction));
  // SubjectPublicKeyInfo header for id-ml-dsa-44 (RFC 9881), then the raw key.
  const key = crypto.createPublicKey({ format: "der", type: "spki", key: Buffer.concat([Buffer.from("30820532300b06096086480165030403110382052100", "hex"), tx.publicKey]) });
  assert.equal(crypto.verify(null, Buffer.from(doc.agent.statement), key, base64ToBytes(doc.agent.signature)), true);
  const context = Buffer.from(getAddressEncoder().encode(tx.payer));
  assert.equal(crypto.verify(null, tx.message, { key, context }, tx.signature), true);
  assert.equal(crypto.verify(null, tx.message, key, tx.signature), false, "the address is part of what is signed");
  assert.equal(typedSignerAddress(tx.publicKey, tx.bump), tx.payer);
  assert.equal(contentSha256(doc.record), doc.content_sha256);
});
