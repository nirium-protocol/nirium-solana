// Registers a post-quantum key for the payer. Once per wallet, and it cannot be changed later.
// Needs a little devnet SOL. Do it before the payments it should cover. Run: node post-quantum.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { pqKeygen, registerPqKey, DEVNET } from "nirium-solana";

const signer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync("payer.json", "utf8"))));
const keys = pqKeygen();
writeFileSync("pq-seed.json", JSON.stringify([...keys.seed]), { flag: "wx", mode: 0o600 }); // rebuilds the key: keep it safe
console.log(await registerPqKey({ signer, keys, network: DEVNET }));
