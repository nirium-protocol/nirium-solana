// A receipt for a USDC transfer you already made. Run: node direct.mjs <transaction>
import { readFileSync, writeFileSync } from "node:fs";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { bindReceipt, verifyReceipt, DEVNET } from "nirium-solana";

const signer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync("payer.json", "utf8"))));
const receipt = await bindReceipt({ mode: "direct", tx: process.argv[2], network: DEVNET, ref: "invoice-7", note: "Design work", signer });
writeFileSync("direct-receipt.json", JSON.stringify(receipt, null, 2));
console.log((await verifyReceipt(receipt)).ok ? "VALID" : "INVALID");
