// What the checker and /compare share: the RPC to ask for each network, reading a receipt out of
// whatever was pasted, and how far the payment side of a comparison could be checked.
import { checkOffline, classify, classifyJson } from "./receipt.ts";
import { fetchCid } from "./ipfs.ts";
import { MAINNET, MAINNET_BROWSER_RPC, NETWORKS } from "./chain.ts";
import type { Comparison } from "nirium-solana/ledger";

/** A browser needs its own mainnet node (see chain.ts); devnet always uses the public one. */
export const rpcFor = (network: string, custom: string | null = null) => (network === MAINNET ? custom ?? MAINNET_BROWSER_RPC : NETWORKS[network].rpc);

export type Side = "decision" | "payment";
export type ReadProblem = "empty" | "unreadable" | "not-found" | "swapped" | "hash-only" | "foreign";

/** The receipt for one side of a comparison: pasted JSON, or a CID fetched and checked. */
export async function readSide(text: string, side: Side): Promise<{ doc: Record<string, any> } | { problem: ReadProblem }> {
  if (!text.trim()) return { problem: "empty" };
  let c = classify(text);
  if (c.kind === "cid") {
    const got = await fetchCid(c.cid);
    if (got.status !== "ok") return { problem: "not-found" };
    c = classifyJson(new TextDecoder().decode(got.bytes));
  }
  if (c.kind === "foreign") return { problem: "foreign" };
  if (c.kind !== "receipt" && c.kind !== "decision") return { problem: "unreadable" };
  if ((c.kind === "decision") !== (side === "decision")) return { problem: "swapped" };
  if (side === "decision" && !c.doc.record?.intent) return { problem: "hash-only" };
  return { doc: c.doc };
}

/** A payment receipt that could not be taken to the chain is "unread", never "invalid"; one the chain contradicts is never "unread". */
export function paymentState(doc: Record<string, any>, c: Comparison): "valid" | "invalid" | "unread" {
  if (c.payment.ok) return "valid";
  return c.payment.checks.every((k) => k.ok || k.unknown) && checkOffline(doc).every((k) => k.ok) ? "unread" : "invalid";
}

/** What /compare says first. A receipt that does not check out comes before anything it states: nobody signed those words. */
export type Headline = "decision-bad" | "payment-bad" | "changed" | "unread" | Comparison["relation"];
export function headline(c: Comparison, payment: "valid" | "invalid" | "unread"): Headline {
  if (!c.decision.ok) return "decision-bad";
  // Both receipts can claim the same attempt while the transfer on chain says something else.
  if (c.relation === "same_attempt" && c.differs.length > 0) return "changed";
  if (payment === "invalid") return "payment-bad";
  // Only a payment read on Solana, with every term equal, can be called this exact payment.
  return c.relation === "same_attempt" && payment !== "valid" ? "unread" : c.relation;
}
