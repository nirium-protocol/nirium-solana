// Pays and signs the receipt with both keys. Run after post-quantum.mjs: node pay-post-quantum.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { createX402Fetch, settlementOf, bindReceipt, verifyReceipt, pqKeygen, DEVNET } from "nirium-solana";

const read = (file) => Uint8Array.from(JSON.parse(readFileSync(file, "utf8")));
const signer = await createKeyPairSignerFromBytes(read("payer.json"));
const pay = createX402Fetch({ signer, network: DEVNET, maxAmountPerPayment: "10000" });
const { transaction } = settlementOf(await pay("http://localhost:4021/data", { headers: { "X-Nirium-Ref": "order-44" } }));

const receipt = await bindReceipt({ tx: transaction, network: DEVNET, ref: "order-44", signer, pqSigner: pqKeygen(read("pq-seed.json")) });
writeFileSync("pq-receipt.json", JSON.stringify(receipt, null, 2));
console.log((await verifyReceipt(receipt, { requirePq: true })).ok ? "VALID" : "INVALID");
