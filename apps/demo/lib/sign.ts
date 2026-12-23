// The sign page: a receipt for a USDC payment that already happened, signed by the wallet that made
// it. The published library builds the receipt from what the chain says; the visitor adds only what
// the chain does not keep. Nothing is sent to Nirium: the receipt stays in the browser, and a link to
// it carries the receipt after the #, which browsers do not send to any server.
import { bindReceipt } from "nirium-solana/receipt";
import { STATEMENT_PREFIX, bytesToBase64 } from "nirium-solana/verify";
import { DEVNET, MAINNET, MAINNET_BROWSER_RPC, NETWORKS, lookupTransaction, rpcFailureOf, type RpcFailure, type Transfer, type TxView } from "./chain.ts";
import { throwawaySigner } from "./practice.ts";
import { verifyReceipt, type Verdict } from "./receipt.ts";

export const NOTE_MAX = 200;
export const REF_MAX = 80;

/** The node to ask about a payment on `network`, from a browser. */
export const nodeFor = (network: string, ownMainnetRpc: string | null) =>
  network === MAINNET ? ownMainnetRpc ?? MAINNET_BROWSER_RPC : NETWORKS[network].rpc;

/** Looks for the payment on both networks at once. `failure` is set when one of them did not answer. */
export async function findPayment(signature: string, ownMainnetRpc: string | null): Promise<{ view: TxView | null; failure: RpcFailure | null }> {
  const answers = await Promise.allSettled([MAINNET, DEVNET].map((n) => lookupTransaction(signature, n, nodeFor(n, ownMainnetRpc))));
  for (const a of answers) if (a.status === "fulfilled" && a.value) return { view: a.value, failure: null };
  const bad = answers.find((a) => a.status === "rejected");
  return { view: null, failure: bad ? rpcFailureOf(bad.reason) ?? "unreachable" : null };
}

export type Problem = "failed" | "no-transfer" | "not-usdc" | "older-instruction" | "inside-program";

/** Which transfers of a transaction a receipt can point to, or why none can. */
export function signable(view: TxView): { options: Transfer[]; problem: Problem | null } {
  if (view.failed) return { options: [], problem: "failed" };
  if (!view.transfers.length) return { options: [], problem: "no-transfer" };
  const usdc = view.transfers.filter((x) => x.usdc);
  if (!usdc.length) return { options: [], problem: "not-usdc" };
  const top = usdc.filter((x) => !x.index.includes("."));
  if (!top.length) return { options: [], problem: "inside-program" };
  const options = top.filter((x) => x.checked);
  return { options, problem: options.length ? null : "older-instruction" };
}

/** An order number when the visitor has none: the Memo written on chain, or the start of the transaction. */
export const defaultRef = (view: TxView) => (view.memos.length === 1 && view.memos[0].length <= REF_MAX ? view.memos[0] : `tx-${view.signature.slice(0, 12)}`);

type Words = { view: TxView; transfer: Transfer; ref: string; note: string; rpcUrl: string };
type SignerLike = NonNullable<Parameters<typeof bindReceipt>[0]["signer"]>;
export type Signed = { doc: Record<string, any>; verdict: Verdict };

const bind = ({ view, transfer, ref, note, rpcUrl }: Words, signer?: SignerLike) => bindReceipt({
  mode: "direct", tx: view.signature, network: view.network, index: Number(transfer.index), rpcUrl, waitMs: 90_000,
  ref: ref.trim() || defaultRef(view), note: note.trim() || undefined, signer,
});

/** Builds the receipt, has the payer sign it, and checks the result like anyone else would. */
export async function signReceipt(w: Words, signer: SignerLike): Promise<Signed> {
  const doc = await bind(w, signer);
  return { doc, verdict: await verifyReceipt(doc, w.view.network, w.rpcUrl) };
}

/** What happens when someone who did not pay signs: a real signature by a key made here, on a real payment. */
export async function strangerReceipt(w: Words): Promise<Signed> {
  const unsigned = await bind(w);
  const key = await throwawaySigner();
  const statement = STATEMENT_PREFIX + unsigned.content_sha256;
  const [dict] = await key.signMessages([{ content: new TextEncoder().encode(statement), signatures: {} }]);
  const { network, ...rest } = unsigned;
  const doc = { ...rest, agent: { alg: "ed25519-solana", key: String(key.address), signature: bytesToBase64((dict as Record<string, Uint8Array>)[key.address]), statement }, network };
  return { doc, verdict: await verifyReceipt(doc, w.view.network, w.rpcUrl) };
}

/** The receipt as text that fits after a #, and back. */
export const toFragment = (doc: unknown) => `r=${bytesToBase64(new TextEncoder().encode(JSON.stringify(doc))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
export function fromFragment(hash: string): string | null {
  const m = hash.match(/^#?r=([A-Za-z0-9_-]+)$/);
  if (!m) return null;
  try {
    const bin = atob(m[1].replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch { return null; }
}
