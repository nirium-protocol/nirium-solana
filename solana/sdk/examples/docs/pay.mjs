// Pays the API, keeps a signed receipt and checks it. Run: node pay.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { createX402Fetch, settlementOf, bindReceipt, verifyReceipt, DEVNET } from "nirium-solana";

const url = "http://localhost:4021/data";
const signer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync("payer.json", "utf8"))));

// 10000 = $0.01: USDC has 6 decimals. Anything above is refused before signing.
const pay = createX402Fetch({ signer, network: DEVNET, maxAmountPerPayment: "10000" });
const res = await pay(url, { headers: { "X-Nirium-Ref": "order-42" } });
const { transaction } = settlementOf(res);
console.log(res.status, await res.json(), transaction);

// The chain has the payment. The receipt adds what it was for, signed by the payer.
const receipt = await bindReceipt({ tx: transaction, network: DEVNET, ref: "order-42", resource: url, note: "Weekly report", signer });
writeFileSync("receipt.json", JSON.stringify(receipt, null, 2));

const { ok } = await verifyReceipt(receipt);
console.log(ok ? "VALID" : "INVALID");
