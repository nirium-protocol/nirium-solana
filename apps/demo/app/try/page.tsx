import type { Metadata } from "next";
import { Try } from "./Try";

const title = "Stop a payment yourself · Nirium on Solana";
const description = "Set a spending limit, let an agent try to pay above it, and keep the signed record of the payment that never happened. No wallet, no funds.";
const image = "https://nirium.xyz/og/solana/explorer?v=4";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { type: "website", siteName: "Nirium", url: "https://nirium.xyz/solana/try", title, description, images: [{ url: image, width: 1200, height: 630, alt: "Nirium on Solana: a receipt signed by whoever pays, checked against Solana in the browser" }] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

export default function TryPage() {
  return <Try />;
}
