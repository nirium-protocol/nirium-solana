// Makes two devnet wallets in this folder: payer.json and seller.json.
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createKeyPairSignerFromBytes } from "@solana/kit";

for (const name of ["payer", "seller"]) {
  const key = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  const bytes = Buffer.concat([Buffer.from(key.d, "base64url"), Buffer.from(key.x, "base64url")]);
  writeFileSync(`${name}.json`, JSON.stringify([...bytes]), { flag: "wx", mode: 0o600 }); // never overwrites
  console.log(name, (await createKeyPairSignerFromBytes(bytes)).address);
}
