// Types for the parts of the nirium-solana package (plain .mjs) this app uses.
declare module "nirium-solana/verify" {
  export type Check = { name: string; ok: boolean; detail: string };
  export function verifyBinding(doc: unknown, opts?: { requireSig?: boolean; requirePq?: boolean; rpc?: string }): Promise<{ ok: boolean; checks: Check[] }>;
  export function contentSha256(record: unknown): string;
  export const VERSION: string;
  export const STATEMENT_PREFIX: string;
  export function bytesToBase64(b: Uint8Array): string;
  export function ed25519Valid(keyBase58: string, message: string, signatureBase64: string): boolean;
}

declare module "nirium-solana/receipt" {
  export function bindReceipt(o: {
    tx: string; network: string; ref: string; mode?: "x402" | "direct"; note?: string; labels?: string[]; index?: number; rpcUrl?: string; waitMs?: number;
    signer?: { address: string; signMessages: (m: { content: Uint8Array; signatures: Record<string, never> }[]) => Promise<Record<string, Uint8Array>[]> };
  }): Promise<Record<string, any>>;
}

declare module "nirium-solana/policy/x402-fetch" {
  export function createPolicyX402Fetch(cfg: { signer: unknown; policy: unknown; network: string; rpcUrl?: string; fetch?: typeof fetch }): (url: string, init?: RequestInit) => Promise<Response>;
}

declare module "nirium-solana/policy/rules" {
  export function createRulesPolicy(cfg: { maxAmount: string; approvalAbove?: string; onDecision?: (r: PolicyRecord) => void }): unknown;
}

type PolicyRecord = { outcome: string; context?: unknown; decision?: unknown; error?: string };

declare module "nirium-solana/decision" {
  export function collectDecisions(): { records: PolicyRecord[]; onDecision: (r: PolicyRecord) => void };
  export function bindDecision(r: PolicyRecord, o: { signer: unknown; ref?: string; note?: string; labels?: string[] }): Promise<{ doc: Record<string, any>; record: Record<string, any> } | null>;
  export const DECISION_VERSION: string;
  export function verifyDecision(doc: unknown, opts?: { record?: unknown }): Promise<{ ok: boolean; checks: { name: string; ok: boolean; detail?: string }[] }>;
}

declare module "nirium-solana" {
  const everything: Record<string, unknown>;
  export = everything;
}
