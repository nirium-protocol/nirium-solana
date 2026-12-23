// The practice page: a paying agent with a spending limit, run with the published library and
// nothing simulated in the decision. The seller is a stub inside this page that answers 402. The
// library builds the devnet payment, the pre-sign policy decodes it and decides, and the throwaway
// key signs a decision receipt. The payment itself is never sent anywhere, refused or not.

import { generateKeyPairSigner } from "@solana/kit";
import { createPolicyX402Fetch } from "nirium-solana/policy/x402-fetch";
import { createRulesPolicy } from "nirium-solana/policy/rules";
import { bindDecision, collectDecisions, verifyDecision } from "nirium-solana/decision";
import { DEVNET, NETWORKS } from "./chain.ts";

export const PRICES = ["10000", "500000", "5000000"] as const; // $0.01, $0.50, $5.00 in atomic USDC
/** .example never resolves (RFC 2606): the seller only exists in this page. */
export const SELLER_URL = "https://practice-seller.example/report";
/** The team's devnet receiving wallet, the one in evidence/. It receives nothing from this page. */
export const PAY_TO = "4xdH6PvKDqntiHqFea5x6XQpJ4wtgrK5qS42nu7KQZt";
/** The devnet fee payer that PayAI, an independent facilitator, publishes at /supported (23 Dec 2026). */
export const FEE_PAYER = "2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4";

export type Signer = Awaited<ReturnType<typeof generateKeyPairSigner>>;
export type Practice = { outcome: "DENY" | "SIGNED"; doc: Record<string, any> };

/** A key made in this tab, not extractable, gone when the tab closes. It holds no funds. */
export const throwawaySigner = (): Promise<Signer> => generateKeyPairSigner();

/** A seller that lives in this page: 402 first, and on the paid retry it drops the payment. */
export function stubSeller(price: string, seen: { signedPayments: number }): typeof fetch {
  const required = btoa(JSON.stringify({
    x402Version: 2,
    error: "Payment required",
    resource: { url: SELLER_URL, description: "Practice report", mimeType: "application/json" },
    accepts: [{
      scheme: "exact", network: DEVNET, asset: NETWORKS[DEVNET].usdc, amount: price, payTo: PAY_TO,
      maxTimeoutSeconds: 60, extra: { feePayer: FEE_PAYER },
    }],
  }));
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (headers.has("PAYMENT-SIGNATURE")) { seen.signedPayments++; return new Response("{}", { status: 200 }); }
    return new Response("{}", { status: 402, headers: { "PAYMENT-REQUIRED": required } });
  }) as typeof fetch;
}

/** One attempt: the seller asks `price`, the agent may spend up to `limit` (atomic USDC). */
export async function attempt({ price, limit, signer, note }: { price: string; limit: string; signer: Signer; note: string }): Promise<Practice> {
  const log = collectDecisions();
  const seen = { signedPayments: 0 };
  const pay = createPolicyX402Fetch({
    signer, network: DEVNET, rpcUrl: NETWORKS[DEVNET].rpc, fetch: stubSeller(price, seen),
    policy: createRulesPolicy({ maxAmount: limit, onDecision: log.onDecision }),
  });
  let failure: unknown = null;
  try { await pay(SELLER_URL); } catch (e) { failure = e; }
  const rec = log.records.find((r) => r.outcome === "DENY" || r.outcome === "SIGNED");
  if (!rec) throw failure ?? new Error("the policy made no decision");
  const outcome = rec.outcome as Practice["outcome"];
  // What the page says next depends on these two staying true.
  if (outcome === "DENY" && seen.signedPayments !== 0) throw new Error("a refused payment was signed");
  const bound = await bindDecision(rec, { signer, ref: `practice-${crypto.randomUUID()}`, note, labels: ["practice"] });
  if (!bound) throw new Error("no decoded payment to describe");
  return { outcome, doc: bound.doc };
}

/** The same receipt with its amount lowered to the cent after signing, checked again. */
export function editedAmount(doc: Record<string, any>): Record<string, any> {
  const d = structuredClone(doc);
  d.record.intent.amount = d.record.intent.amount === "1" ? "2" : "1";
  return d;
}

export const check = (doc: unknown) => verifyDecision(doc);
