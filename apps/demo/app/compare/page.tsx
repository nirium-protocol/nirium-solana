import type { Metadata } from "next";
import { Compare } from "./Compare";

const title = "Decided and paid, side by side · Nirium on Solana";
const description = "Paste the receipt of what your policy decided and the receipt of the payment that came after. See which terms match and which one changed, read from Solana in your browser.";
const image = "https://nirium.xyz/og/solana/explorer?v=4";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { type: "website", siteName: "Nirium", url: "https://nirium.xyz/solana/compare", title, description, images: [{ url: image, width: 1200, height: 630, alt: "Nirium on Solana: a receipt signed by whoever pays, checked against Solana in the browser" }] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

export default function ComparePage() {
  return <Compare />;
}
