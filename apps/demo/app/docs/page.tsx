import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EXAMPLES, type Example } from "@/lib/docs.ts";
import { DocsPage } from "./Docs";

const title = "Docs · Nirium on Solana";
const description = "Charge for an API, pay for one, stop a payment before it is signed, and keep a receipt anyone can check. Copy, paste and run on Solana devnet.";
const image = "https://nirium.xyz/og/solana?v=4";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { type: "website", siteName: "Nirium", url: "https://nirium.xyz/solana/docs", title, description, images: [{ url: image, width: 1200, height: 630, alt: "Nirium on Solana: a receipt signed by whoever pays, checked against Solana in the browser" }] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

// Read once, at build time: the page is static.
export default function Page() {
  const dir = join(process.cwd(), "../../solana/sdk/examples/docs");
  const code = Object.fromEntries(EXAMPLES.map((e) => [e, readFileSync(join(dir, `${e}.mjs`), "utf8").replace(/\r\n/g, "\n").trimEnd()])) as Record<Example, string>;
  return <DocsPage code={code} />;
}
