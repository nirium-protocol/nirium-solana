import type { Metadata } from "next";
import { DocsPage } from "./Docs";
import { readExamples } from "./read";

const title = "Docs · Nirium on Solana";
const description = "Charge for an API, pay for one, stop a payment before it is signed, and keep a receipt anyone can check. Copy, paste and run on Solana devnet.";
const image = "https://nirium.xyz/og/solana?v=4";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { type: "website", siteName: "Nirium", url: "https://nirium.xyz/solana/docs", title, description, images: [{ url: image, width: 1200, height: 630, alt: "Nirium on Solana: a receipt signed by whoever pays, checked against Solana in the browser" }] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

export default function Page() {
  return <DocsPage code={readExamples()} />;
}
