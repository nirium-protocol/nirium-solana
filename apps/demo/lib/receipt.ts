// Runs the same verifier as `npx -p nirium-solana nirium-verify-svm` (nirium-solana/verify, the shared core) on a
// receipt the visitor pasted, and sorts the result for the page. Nothing leaves the browser except
// the RPC calls the verifier makes to the receipt's own network.

import { parseReceiptJson, verifyBinding, verifyBindingDocument, type Check } from "nirium-solana/verify";
import { extractCid } from "./ipfs.ts";
import { NETWORKS, MAINNET, extractSignature, rpcFailureOf, type RpcFailure } from "./chain.ts";

export type Input =
  | { kind: "receipt"; doc: Record<string, any>; network: string }
  | { kind: "decision"; doc: Record<string, any>; network: string }
  | { kind: "signature"; signature: string }
  | { kind: "cid"; cid: string }
  | { kind: "foreign"; family: "stellar" | "evm" }
  | { kind: "invalid"; reason: "not-json" | "two-readings" | "not-a-receipt" | "unknown-network" | "unrecognized" };

/** Decides what was pasted: a CID (or gateway URL), a transaction signature, or a receipt. The
 *  network comes from the receipt itself, never from the page. */
export function classify(text: string): Input {
  const t = text.trim();
  if (!t) return { kind: "invalid", reason: "unrecognized" };
  if (t.startsWith("{")) return classifyJson(t);
  const cid = extractCid(t);
  if (cid) return { kind: "cid", cid };
  const signature = extractSignature(t);
  if (signature) return { kind: "signature", signature };
  if (/^0x[0-9a-fA-F]{64}$/.test(t)) return { kind: "foreign", family: "evm" };
  return { kind: "invalid", reason: "unrecognized" };
}

/** A receipt as text. A repeated key is refused: this page would show one value and another program the other. */
export function classifyJson(text: string): Input {
  let doc: any;
  try { doc = parseReceiptJson(text); }
  catch (e) { return { kind: "invalid", reason: e instanceof SyntaxError ? "not-json" : "two-readings" }; }
  return classifyDoc(doc);
}

/** A parsed document: a receipt for this page's networks, one for another network, or neither. */
export function classifyDoc(doc: any): Input {
  const decision = doc?.version === "nirium-decision-v1";
  const network = decision ? doc.network : doc?.record?.payment?.network ?? doc?.network;
  const known = typeof network === "string" && !!NETWORKS[network];
  if (typeof network === "string" && network.startsWith("stellar:")) return { kind: "foreign", family: "stellar" };
  if (typeof network === "string" && network.startsWith("eip155:")) return { kind: "foreign", family: "evm" };
  // A decision receipt (what the payer's pre-sign policy decided, refusals included) has no
  // transfer to bind to: it is checked by its hash and the payer's signature.
  if (decision) return known ? { kind: "decision", doc, network } : { kind: "invalid", reason: "unknown-network" };
  if (typeof doc?.record?.payment?.network !== "string") return { kind: "invalid", reason: "not-a-receipt" };
  if (!known) return { kind: "invalid", reason: "unknown-network" };
  return { kind: "receipt", doc, network };
}

/** Where a receipt or transaction of another network can be checked. */
export const FOREIGN_URL = { stellar: "https://nirium.xyz/verify", evm: "https://nirium.xyz/avalanche/explorer" } as const;

/**
 * What can be checked without the chain: the shape of the document, the hash of the record, who signed,
 * the signatures and the optional fields. When all of it passes the receipt is still not VALID; when
 * something fails, no chain can make it valid.
 */
export const checkOffline = (doc: unknown): Check[] => verifyBindingDocument(doc).checks;

export type Verdict =
  | { status: "valid" | "invalid"; checks: Check[] }
  | { status: "incomplete"; checks: Check[]; failure: RpcFailure }
  | { status: "needs-rpc" }
  | { status: "rpc-error"; failure: RpcFailure }
  | { status: "bad-input"; message: string };

export async function verifyReceipt(doc: unknown, network: string, customRpc: string | null): Promise<Verdict> {
  if (network === MAINNET && !customRpc) return { status: "needs-rpc" };
  const offline = checkOffline(doc);
  if (offline[0].name === "document is well-formed") return { status: "bad-input", message: offline[0].detail };
  let res;
  try {
    res = await verifyBinding(doc, { rpc: customRpc ?? undefined });
  } catch (e) {
    // The document reads well, so what failed is the node, whatever the error says.
    return offline.every((c) => c.ok) ? { status: "rpc-error", failure: rpcFailureOf(e) ?? "unreachable" } : { status: "invalid", checks: offline };
  }
  // A check the chain did not answer is not a verdict on the receipt; one that failed is, also next to it.
  const unread = res.checks.find((c) => c.unknown);
  if (unread?.unknown && res.checks.every((c) => c.ok || c.unknown))
    return { status: "incomplete", checks: res.checks, failure: unread.unknown === "rpc" ? rpcFailureOf(unread.detail) ?? "unreachable" : unread.unknown };
  return { status: res.ok ? "valid" : "invalid", checks: res.checks };
}

/** Checks the chain answers, as opposed to checks of the receipt document on its own. */
export const isChainCheck = (name: string) =>
  /genesis|^tx |txVersion|^top-level ix|^ix |^transfer\.|single-key|authority signed|destination balance|Memo/.test(name);

/** Key for a plain-language reason (see i18n.ts), when a check has one. */
export function reasonKey(name: string): string | null {
  if (name.startsWith("content_sha256")) return "hash";
  if (name.startsWith("agent.statement")) return "statement";
  if (name.startsWith("ed25519 signature")) return "signature";
  if (name.startsWith("agent.key")) return "signer";
  if (name.startsWith("agent block")) return "unsigned";
  if (name === "transfer.amount == payment.amount" || name.startsWith("destination balance")) return "amount";
  if (name.startsWith("transfer.destination")) return "destination";
  if (name.startsWith("transfer.authority")) return "authority";
  if (name.startsWith("Memo text")) return "memo";
  if (name.startsWith("tx found")) return "tx";
  if (/^(top-level ix|ix )/.test(name)) return "index";
  return null;
}
