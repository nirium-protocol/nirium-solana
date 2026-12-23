import type { Metadata } from "next";
import { Sign } from "./Sign";

const title = "Sign a receipt for a payment · Nirium on Solana";
const description = "Paste a USDC payment you already made on Solana, write what it was for and sign it with the wallet that paid. Anyone can check the receipt. Free, no account.";
const image = "https://nirium.xyz/og/solana/explorer?v=4";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { type: "website", siteName: "Nirium", url: "https://nirium.xyz/solana/sign", title, description, images: [{ url: image, width: 1200, height: 630, alt: "Nirium on Solana: a receipt signed by whoever pays, checked against Solana in the browser" }] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

export default function SignPage() {
  return <Sign />;
}
