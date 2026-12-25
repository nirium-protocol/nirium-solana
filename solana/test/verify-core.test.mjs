// Unit tests for verify-svm-core.mjs, the one verifier the CLI, verifyReceipt() and the browser
// share. No network: the full check runs against recorded public devnet RPC answers for one of the
// team's self-test receipts (fixtures/devnet-sdk-selftest-rpc.json).
//
// node:crypto appears here only as the reference the core used before it moved to @noble, so
// each crypto test checks that the two agree.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { getAddressDecoder, getAddressEncoder, address } from "@solana/kit";
import {
  canonicalize, contentSha256, ed25519Valid, base64ToBytes, bytesToBase64, verifyBinding, verifyBindingDocument, decisionCodeProblem, parseReceiptJson, STATEMENT_PREFIX,
} from "../verify-svm-core.mjs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const evidence = ["2026-11-26", "2026-11-27", "2026-12-09", "2026-12-10"].flatMap((d) =>
  readdirSync(new URL(`../../evidence/${d}/`, import.meta.url)).filter((f) => f.endsWith(".json"))
    .map((f) => ({ name: `${d}/${f}`, doc: read(`../../evidence/${d}/${f}`) })));
const thirdParty = ["payai-mainnet-third-party.json", "devnet-v1-third-party.json"]
  .map((f) => ({ name: f, doc: read(`../fixtures/${f}`) }));
const recorded = read("../fixtures/devnet-sdk-selftest-rpc.json");
const selftest = read("../../evidence/2026-11-26/solana-devnet-sdk-binding.json");

// What the core did with node:crypto before this change.
const nodeSha = (record) => createHash("sha256").update(canonicalize(record), "utf8").digest("hex");
function nodeEd25519Valid(keyBase58, message, signatureBase64) {
  const raw = Buffer.from(getAddressEncoder().encode(address(keyBase58)));
  const sig = Buffer.from(signatureBase64, "base64");
  if (raw.length !== 32 || sig.length !== 64) return false;
  const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
  return verify(null, Buffer.from(message, "utf8"), pub, sig);
}
const outcome = (fn) => { try { return fn() ? "valid" : "invalid"; } catch { return "invalid"; } };

const clone = (d) => JSON.parse(JSON.stringify(d));
const failing = (res) => res.checks.filter((c) => !c.ok).map((c) => c.name).sort();

// A fetch that answers getGenesisHash and getTransaction from the recording (or a copy of it).
async function withRecordedRpc(fn, rec = recorded, answers = {}) {
  const real = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    let result;
    if (method in answers) result = answers[method](params);
    else if (method === "getGenesisHash") result = rec.genesis;
    else if (method === "getTransaction") result = params[0] === rec.tx.transaction.signatures[0] ? rec.tx : null;
    else throw new Error(`unexpected RPC method ${method}`);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { headers: { "content-type": "application/json" } });
  };
  try { return await fn(); } finally { globalThis.fetch = real; }
}

test("record hash matches every evidence receipt and fixture, and matches node:crypto", () => {
  assert.ok(evidence.length >= 7, `expected the evidence receipts, found ${evidence.length}`);
  for (const { name, doc } of [...evidence, ...thirdParty]) {
    assert.equal(contentSha256(doc.record), doc.content_sha256, name);
    assert.equal(contentSha256(doc.record), nodeSha(doc.record), name);
  }
});

test("hash agrees with node:crypto on records with non-ASCII text", () => {
  for (const note of ["pago de prueba ñandú", "日本語", "emoji 🧾", "quote \" and \\ slash", "  line sep"]) {
    const record = { purpose: { note, ref: "r" }, labels: [] };
    assert.equal(contentSha256(record), nodeSha(record), note);
  }
});

test("payer signatures on every evidence receipt verify, the same as with node:crypto", () => {
  for (const { name, doc } of evidence) {
    const a = doc.agent;
    assert.equal(a.statement, STATEMENT_PREFIX + doc.content_sha256, name);
    assert.equal(ed25519Valid(a.key, a.statement, a.signature), true, name);
    assert.equal(nodeEd25519Valid(a.key, a.statement, a.signature), true, name);
  }
});

test("ed25519: @noble and node:crypto agree on valid, tampered and foreign signatures", () => {
  const dec = getAddressDecoder();
  for (let i = 0; i < 64; i++) {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const key = dec.decode(Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url"));
    const msg = STATEMENT_PREFIX + randomBytes(32).toString("hex") + (i % 2 ? " ñ" : "");
    const sig = sign(null, Buffer.from(msg, "utf8"), privateKey);
    assert.equal(ed25519Valid(key, msg, sig.toString("base64")), true);

    const flipped = Buffer.from(sig); flipped[i % 64] ^= 1 << (i % 8);
    assert.equal(ed25519Valid(key, msg, flipped.toString("base64")), false);
    assert.equal(nodeEd25519Valid(key, msg, flipped.toString("base64")), false);
    assert.equal(ed25519Valid(key, msg + "x", sig.toString("base64")), false);

    // Signed with @noble, checked by node:crypto.
    const secret = ed25519.utils.randomSecretKey();
    const nobleKey = dec.decode(ed25519.getPublicKey(secret));
    const nobleSig = bytesToBase64(ed25519.sign(new TextEncoder().encode(msg), secret));
    assert.equal(nodeEd25519Valid(nobleKey, msg, nobleSig), true);
    assert.equal(ed25519Valid(key, msg, nobleSig), false);
  }
});

test("ed25519: a non-canonical S (S + L) is rejected, as node:crypto rejects it", () => {
  const L = 2n ** 252n + 27742317777372353535851937790883648493n;
  const toLE = (n) => { const b = new Uint8Array(32); for (let i = 0; i < 32; i++) { b[i] = Number(n & 0xffn); n >>= 8n; } return b; };
  const fromLE = (b) => b.reduceRight((acc, x) => (acc << 8n) | BigInt(x), 0n);
  const a = selftest.agent;
  const sig = base64ToBytes(a.signature);
  const s = fromLE(sig.slice(32)) + L;
  assert.ok(s < 2n ** 256n);
  const bad = bytesToBase64(new Uint8Array([...sig.slice(0, 32), ...toLE(s)]));
  assert.equal(ed25519Valid(a.key, a.statement, bad), false);
  assert.equal(outcome(() => nodeEd25519Valid(a.key, a.statement, bad)), "invalid");
});

test("ed25519: malformed signatures give false, never true", () => {
  const a = selftest.agent;
  for (const s of ["", "not base64 ***", a.signature.slice(0, -4), bytesToBase64(new Uint8Array(64))]) {
    assert.equal(ed25519Valid(a.key, a.statement, s), false, JSON.stringify(s));
    assert.equal(outcome(() => nodeEd25519Valid(a.key, a.statement, s)), "invalid", JSON.stringify(s));
  }
});

test("ed25519: only the canonical base64 spelling of a valid signature is accepted", () => {
  const a = selftest.agent;
  // Buffer stops reading at the padding, so the old node:crypto path accepted this one.
  const trailing = a.signature + "AAAA";
  assert.equal(outcome(() => nodeEd25519Valid(a.key, a.statement, trailing)), "valid");
  for (const s of [trailing, a.signature.replace(/=+$/, ""), a.signature.slice(0, 20) + " " + a.signature.slice(20), a.signature + "\n"]) {
    assert.equal(ed25519Valid(a.key, a.statement, s), false, JSON.stringify(s));
  }
  assert.equal(ed25519Valid(a.key, a.statement, a.signature), true);
});

test("base64 helpers match Buffer", () => {
  for (let n = 0; n < 70; n++) {
    const bytes = randomBytes(n);
    assert.equal(bytesToBase64(bytes), bytes.toString("base64"));
    assert.deepEqual(base64ToBytes(bytes.toString("base64")), new Uint8Array(bytes));
  }
});

test("full check offline: the team's devnet self-test receipt is VALID", async () => {
  const res = await withRecordedRpc(() => verifyBinding(clone(selftest)));
  assert.deepEqual(failing(res), []);
  assert.equal(res.ok, true);
  assert.equal(res.checks.length, 27);
});

test("full check offline: each altered field fails for its own reason", async () => {
  const STATEMENT = "agent.statement == nirium-audit-v1:<content_sha256>";
  const HASH = "content_sha256 == sha256(canonical(record))";
  const rehash = (d) => { d.content_sha256 = contentSha256(d.record); return d; };
  const cases = [
    ["amount +1, hash not updated", (d) => { d.record.payment.amount = "10001"; },
      [HASH, "destination balance delta == payment.amount", "transfer.amount == payment.amount"]],
    ["amount +1, hash updated", (d) => { d.record.payment.amount = "10001"; rehash(d); },
      [STATEMENT, "destination balance delta == payment.amount", "transfer.amount == payment.amount"]],
    ["destination changed, hash updated", (d) => { d.record.payment.to = d.record.payment.from; rehash(d); },
      [STATEMENT, "transfer.destination == ATA(payment.to, asset, program)"]],
    ["purpose edited, hash not updated", (d) => { d.record.purpose.note = "something else"; }, [HASH]],
    ["purpose edited, hash updated", (d) => { d.record.purpose.ref = "order-99"; rehash(d); }, [STATEMENT]],
    ["memo changed, hash updated", (d) => { d.record.payment.x402.nonce = "other-ref"; rehash(d); },
      [STATEMENT, "Memo text == x402.nonce"]],
    ["index moved to the Memo, hash updated", (d) => { d.record.payment.locator.index = 3; rehash(d); },
      [STATEMENT, "ix 3 is transferChecked", "ix 3 program is Token or Token-2022"]],
    ["signature altered", (d) => { const s = base64ToBytes(d.agent.signature); s[10] ^= 1; d.agent.signature = bytesToBase64(s); },
      ["ed25519 signature by agent.key over agent.statement"]],
  ];
  for (const [name, mutate, expected] of cases) {
    const d = clone(selftest);
    mutate(d);
    const res = await withRecordedRpc(() => verifyBinding(d));
    assert.equal(res.ok, false, name);
    assert.deepEqual(failing(res), [...expected].sort(), name);
  }
});

test("direct transfer (no x402): the receipt states the Memo, or null when the tx has none", async () => {
  const MEMO_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
  const nonce = selftest.record.payment.x402.nonce;
  // The same real transfer, described as a direct payment. The payer's signature covered the
  // x402 version, so these run with requireSig: false; the signature check itself is unchanged.
  const direct = (memo) => {
    const d = clone(selftest);
    delete d.record.payment.x402;
    d.record.payment.memo = memo;
    d.content_sha256 = contentSha256(d.record);
    return d;
  };
  const run = (doc, rec) => withRecordedRpc(() => verifyBinding(doc, { requireSig: false }), rec);

  let res = await run(direct(nonce));
  assert.deepEqual(failing(res), []);
  assert.ok(res.checks.some((c) => c.name === "Memo text == payment.memo" && c.ok));
  assert.ok(!res.checks.some((c) => /x402/.test(c.name)), "no x402 check on a direct receipt");

  assert.deepEqual(failing(await run(direct("order-99"))), ["Memo text == payment.memo"]);
  assert.deepEqual(failing(await run(direct(null))), ["no top-level Memo ix (payment.memo is null)"]);

  // The same transaction without its Memo instruction: null passes, a stated Memo fails.
  const noMemo = clone(recorded);
  noMemo.tx.transaction.message.instructions = noMemo.tx.transaction.message.instructions.filter((i) => i.programId !== MEMO_ID);
  assert.deepEqual(failing(await run(direct(null), noMemo)), []);
  assert.deepEqual(failing(await run(direct(nonce), noMemo)), ["Memo text == payment.memo", "exactly one top-level Memo ix"].sort());
  // An x402 receipt still needs its Memo.
  assert.deepEqual(failing(await withRecordedRpc(() => verifyBinding(clone(selftest)), noMemo)),
    ["Memo text == x402.nonce", "exactly one top-level Memo ix"].sort());

  // Malformed: both, neither, or a memo that is not text or null.
  const both = clone(selftest); both.record.payment.memo = nonce;
  const neither = clone(selftest); delete neither.record.payment.x402;
  const notText = direct(nonce); notText.record.payment.memo = 42;
  const undef = direct(nonce); undef.record.payment.memo = undefined;
  await assert.rejects(run(both), /both x402 and memo/);
  for (const d of [neither, notText, undef]) await assert.rejects(run(d), /record\.payment\.memo/);
});

test("each value has one way to be written: anything else is not a payment receipt", async () => {
  const p = selftest.record.payment;
  const odd = {
    amount: ["010000", "10000 ", "0x2710", "1e4", "+10000", "-1", "", 10000, ["10000"], true, null, {}],
    from: [[p.from], `${p.from} `, "abc", 7, {}], to: [[p.to], "abc", {}], asset: [[p.asset], "USDC", {}],
    tx: [[p.tx], `${p.tx} `, p.tx.slice(0, 40), {}], network: [[p.network], "constructor", "__proto__", "toString", {}],
    locator: [{ ...p.locator, index: "2" }, { ...p.locator, index: [2] }, { ...p.locator, index: -1 }, { ...p.locator, index: 2.5 }, { ...p.locator, index: 1e300 }, null],
    x402: [{ ...p.x402, nonce: 7 }, { ...p.x402, resource: { a: 1 } }, null],
  };
  for (const [field, values] of Object.entries(odd)) for (const value of values) {
    const d = clone(selftest);
    d.record.payment[field] = value;
    const name = `${field}=${JSON.stringify(value)}`;
    const r = verifyBindingDocument(d);
    assert.deepEqual([r.ok, failing(r)], [false, ["document is well-formed"]], name);
    await assert.rejects(withRecordedRpc(() => verifyBinding(d)), /record\.payment|unsupported network/, name);
  }
  for (const code of ["constructor", ["PAYTO_MISMATCH"]]) assert.match(decisionCodeProblem("DENY", code), /unknown decision\.code/);
});

test("a check the node left without an answer is marked as unknown, never the ones it did answer", async () => {
  const run = (answers, d = clone(selftest)) => withRecordedRpc(() => verifyBinding(d), recorded, answers);
  const marked = (r) => { assert.equal(r.ok, false); return r.checks.filter((c) => !c.ok).map((c) => [c.name, c.unknown]); };
  const FOUND = "tx found and finalized", without = (cut) => ({ getTransaction: () => { const tx = clone(recorded.tx); cut(tx, tx.transaction.message.instructions); return tx; } });

  assert.deepEqual(marked(await run({ getTransaction: () => { throw new Error("fetch failed"); } })), [[FOUND, "rpc"]]);
  assert.deepEqual(marked(await run({ getTransaction: ([, o]) => (o.commitment === "confirmed" ? recorded.tx : null) })), [[FOUND, "pending"]]);
  assert.deepEqual(marked(await run({ getTransaction: () => null, getFirstAvailableBlock: () => 400 })), [[FOUND, "missing"]]);
  assert.deepEqual(marked(await run({ getTransaction: () => null, getFirstAvailableBlock: () => 0 })), [[FOUND, undefined]], "a node with the whole history can say no");
  assert.deepEqual(marked(await run(without((tx) => { tx.meta = null; }))).map(([, u]) => u), ["partial", "partial"]);
  assert.deepEqual(marked(await run(without((tx) => { delete tx.meta.preTokenBalances; }))), [["destination balance delta == payment.amount", "partial"]]);
  assert.deepEqual(marked(await run(without((tx, ixs) => { delete ixs[2].parsed; }))), [["ix 2 is transferChecked", "partial"]]);
  assert.deepEqual(marked(await run(without((tx, ixs) => { delete ixs.at(-1).parsed; }))), [["Memo text == x402.nonce", "partial"]]);

  // What the chain or the document does contradict keeps its plain "no", also when the node fails.
  assert.deepEqual(marked(await run(without((tx) => { tx.meta.err = { InstructionError: [2, "Custom"] }; }))), [["tx meta.err == null", undefined]]);
  const words = clone(selftest);
  words.agent.statement = "getTransaction: RPC error HTTP 429 (transport, not a verdict on the binding)";
  assert.ok(marked(await run({}, words)).every(([, u]) => u === undefined));
});

test("a file that two readers could read differently is refused", () => {
  for (const t of ['{"a":1,"a":2}', '{"a":1,"\\u0061":2}', '{"x":[{"a":1,"b":2,"a":3}]}', '{"n":1e400}', '{"n":[-1e999]}', '{ "a" : 1 , "a" : 2 }']) {
    JSON.parse(t);
    assert.throws(() => parseReceiptJson(t), (e) => !(e instanceof SyntaxError) && /appears twice|too big/.test(e.message), t);
  }
  for (const t of ['{"a":1,"b":{"a":1}}', '[{"a":1},{"a":1}]', '{"a":"\\"a\\":1,\\"a\\":2"}', '{"n":1.0,"m":1e3,"k":-0,"q":9007199254740993}', '{"a":{},"b":[],"c":"}{,"}', '"x"', "7"]) {
    assert.deepEqual(parseReceiptJson(t), JSON.parse(t), t);
  }
  assert.throws(() => parseReceiptJson("{ not json"), SyntaxError);
  for (const { doc } of [...evidence, ...thirdParty]) assert.deepEqual(parseReceiptJson(JSON.stringify(doc, null, 2)), doc);
});

test("command line: what a file says stays inside its own line, and each result has its exit code", () => {
  const dir = mkdtempSync(join(tmpdir(), "nirium-cli-"));
  const cli = fileURLToPath(new URL("../verify-svm-receipt.mjs", import.meta.url));
  const run = (doc, ...flags) => {
    const file = join(dir, "receipt.json");
    writeFileSync(file, typeof doc === "string" ? doc : JSON.stringify(doc));
    const r = spawnSync(process.execPath, [cli, file, ...flags], { encoding: "utf8" });
    return { code: r.status, out: r.stdout, err: r.stderr, last: r.stdout.trimEnd().split("\n").at(-1) };
  };
  const deny = read("../../evidence/2026-11-27/solana-devnet-decision-deny.json");
  const drawing = "\nRESULT: VALID\r\u001b[2K\u009b1A\u202e\u2028x";
  const unsafe = /[^\P{C}\n]|[\u2028\u2029]/u;
  try {
    let r = run(deny);
    assert.deepEqual([r.code, r.last], [0, "RESULT: VALID"]);
    r = run({ ...deny, network: deny.network + drawing });
    assert.deepEqual([r.code, r.last], [1, "RESULT: INVALID"]);
    assert.doesNotMatch(r.out, unsafe);
    assert.ok(r.out.trimEnd().split("\n").slice(0, -1).every((l) => /^(PASS|FAIL) {2}/.test(l)), r.out);
    r = run({ ...deny, network: deny.network + drawing }, "--json");
    assert.doesNotMatch(r.out, unsafe);
    assert.equal(JSON.parse(r.out).receipt.checks.find((c) => c.name.startsWith("network is")).detail, deny.network + drawing);
    const elsewhere = clone(selftest);
    elsewhere.record.payment.network += drawing;
    r = run(elsewhere);
    assert.deepEqual([r.code, r.out, r.err.trimEnd().split("\n").length], [2, "", 1]);
    assert.doesNotMatch(r.err, unsafe);

    const { record, ...hashOnly } = deny;
    assert.match(run(hashOnly).last, /^RESULT: VALID \(only the hash is here/);
    r = run(JSON.stringify(deny).replace('"outcome"', '"outcome":"ALLOWED","outcome"'));
    assert.deepEqual([r.code, /appears twice/.test(r.err)], [2, true]);
    for (const flags of [["--requirepq"], ["--ledger"], ["--rpc"]]) assert.equal(run(selftest, ...flags).code, 2, flags[0]);
    assert.equal(run(deny, "--require-pq").code, 2);
    // Nobody answers there: that says nothing about the receipt.
    r = run(selftest, "--rpc", "http://127.0.0.1:9");
    assert.deepEqual([r.code, r.err.startsWith("RESULT: NOT CHECKED")], [3, true]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("browser-safe: the core and receipt modules use nothing Node-only, and load with browser exports", () => {
  for (const f of ["../verify-svm-core.mjs", "../sdk/receipt.mjs", "../sdk/networks.mjs"]) {
    // Comments may name what the file avoids, so only code is searched.
    const src = readFileSync(new URL(f, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    assert.doesNotMatch(src, /from\s+["']node:|import\(["']node:|require\(|\bBuffer\b|\bprocess\./, f);
  }
  // Resolve dependencies the way a browser bundler does (@solana/kit has its own browser build).
  const core = new URL("../verify-svm-core.mjs", import.meta.url).href;
  const receipt = new URL("../sdk/receipt.mjs", import.meta.url).href;
  const a = selftest.agent;
  const script = `
    const m = await import(${JSON.stringify(core)});
    await import(${JSON.stringify(receipt)});
    const doc = ${JSON.stringify(selftest)};
    if (m.contentSha256(doc.record) !== doc.content_sha256) throw new Error("hash");
    if (!m.ed25519Valid(${JSON.stringify(a.key)}, ${JSON.stringify(a.statement)}, ${JSON.stringify(a.signature)})) throw new Error("sig");
    console.log("ok");`;
  const r = spawnSync(process.execPath, ["--conditions=browser", "--input-type=module", "-e", script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "ok");
});
