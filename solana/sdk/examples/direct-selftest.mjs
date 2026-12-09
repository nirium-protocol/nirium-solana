// direct-selftest.mjs - a receipt for a payment that is NOT x402: the payer sends USDC straight to
// a wallet (the way a backend pays a supplier, or a person pays from a wallet), with the order ref
// as the Memo. Then bindReceipt({ mode: "direct" }) binds a payer-signed receipt to that exact
// transfer, and verifyReceipt checks it against the chain. Team self-test; never usage.
//
//   NIRIUM_PAYER_KEYPAIR=<path> PAY_TO=<wallet> node examples/direct-selftest.mjs --ref selftest-<date>-sol-direct-01 [--amount 10000] [--no-memo] [--out receipt.json]
//   Mainnet (real USDC): add --mainnet and NIRIUM_ALLOW_MAINNET=1.
//
// The payer pays its own network fee, unless FEE_PAYER_KEYPAIR names another wallet that pays it
// (a backend sponsoring fees); the payer still signs as the transfer authority. PAY_TO must
// already have its USDC token account. Amount in atomic USDC, capped at 50000 (0.05 USDC).

import { readFileSync, writeFileSync } from "node:fs";
import {
  AccountRole, appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createSolanaRpc, createTransactionMessage,
  getBase64EncodedWireTransaction, getSignatureFromTransaction, pipe, setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners, address,
} from "@solana/kit";
import { associatedTokenAddress } from "../../policy/svm-policy.mjs";
import { bindReceipt, verifyReceipt, DEVNET, MAINNET, getNetwork, REF_RE } from "../index.mjs";

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const CAP = 50_000n;

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : d; };
const has = (k) => process.argv.includes(`--${k}`);
const ref = arg("ref");
const keyPath = process.env.NIRIUM_PAYER_KEYPAIR;
const payTo = process.env.PAY_TO;
if (!ref || !keyPath || !payTo) { console.error("need --ref, NIRIUM_PAYER_KEYPAIR and PAY_TO"); process.exit(2); }
if (!REF_RE.test(ref)) { console.error("--ref must match " + REF_RE); process.exit(2); }
const network = has("mainnet") ? MAINNET : DEVNET;
if (network === MAINNET && process.env.NIRIUM_ALLOW_MAINNET !== "1") { console.error("refusing mainnet without NIRIUM_ALLOW_MAINNET=1 (real funds)"); process.exit(2); }
const amount = BigInt(arg("amount", "10000"));
if (amount <= 0n || amount > CAP) { console.error(`--amount must be 1..${CAP} atomic USDC`); process.exit(2); }

const net = getNetwork(network);
const rpcUrl = process.env.SOLANA_RPC_URL || net.rpc;
const rpc = createSolanaRpc(rpcUrl);
const signer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(keyPath, "utf8"))));
const feePayer = process.env.FEE_PAYER_KEYPAIR
  ? await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(process.env.FEE_PAYER_KEYPAIR, "utf8"))))
  : signer;
const source = await associatedTokenAddress(signer.address, net.usdc, TOKEN_PROGRAM);
const dest = await associatedTokenAddress(payTo, net.usdc, TOKEN_PROGRAM);
if (!(await rpc.getAccountInfo(dest, { encoding: "base64" }).send()).value) { console.error(`PAY_TO has no USDC token account (${dest})`); process.exit(2); }

// SPL Token TransferChecked: discriminator 12, amount u64 LE, decimals u8.
const data = new Uint8Array(10);
data[0] = 12;
new DataView(data.buffer).setBigUint64(1, amount, true);
data[9] = 6;
const transfer = {
  programAddress: address(TOKEN_PROGRAM),
  accounts: [
    { address: source, role: AccountRole.WRITABLE },
    { address: address(net.usdc), role: AccountRole.READONLY },
    { address: dest, role: AccountRole.WRITABLE },
    { address: signer.address, role: AccountRole.READONLY_SIGNER, signer },
  ],
  data,
};
const ixs = [transfer];
if (!has("no-memo")) ixs.push({ programAddress: address(MEMO_PROGRAM), accounts: [], data: new TextEncoder().encode(ref) });

const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
const message = pipe(
  createTransactionMessage({ version: 0 }),
  (m) => setTransactionMessageFeePayerSigner(feePayer, m),
  (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
  (m) => appendTransactionMessageInstructions(ixs, m),
);
const signed = await signTransactionMessageWithSigners(message);
const tx = getSignatureFromTransaction(signed);
await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64", preflightCommitment: "confirmed" }).send();
console.log(`sent ${Number(amount) / 1e6} USDC ${signer.address} -> ${payTo} on ${net.name}${feePayer === signer ? "" : ` (fee paid by ${feePayer.address})`}, tx=${tx}${has("no-memo") ? " (no Memo)" : `, Memo="${ref}"`}`);

const receipt = await bindReceipt({
  tx, network, ref, mode: "direct", labels: ["selftest"], signer, rpcUrl,
  note: "Nirium direct-transfer selftest: no x402, payer-signed receipt bound to the transfer",
});
const v = await verifyReceipt(receipt, { rpcUrl });
for (const c of v.checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.detail ? "  [" + c.detail + "]" : ""}`);
console.log(`receipt ${v.ok ? "VALID" : "INVALID"}, memo in receipt = ${JSON.stringify(receipt.record.payment.memo)}`);
if (arg("out")) { writeFileSync(arg("out"), JSON.stringify(receipt, null, 2) + "\n"); console.log(`wrote ${arg("out")}`); }
process.exitCode = v.ok ? 0 : 1;
