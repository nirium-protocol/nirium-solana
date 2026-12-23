import type { Metadata } from "next";
import { readExamples } from "../docs/read";
import { Developers } from "./Developers";

const title = "Build with Nirium on Solana";
const description = "Charge for your API, let an agent pay with a limit, say no before anything is signed, and keep a receipt anyone can check. Open source, USDC on Solana.";
const image = "https://nirium.xyz/og/solana?v=4";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { type: "website", siteName: "Nirium", url: "https://nirium.xyz/solana/developers", title, description, images: [{ url: image, width: 1200, height: 630, alt: "Nirium on Solana: a receipt signed by whoever pays, checked against Solana in the browser" }] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

export default function Page() {
  return <Developers code={readExamples()} />;
}
