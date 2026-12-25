// Types for the parts of the nirium-solana package (plain .mjs) this app uses.
declare module "nirium-solana/verify" {
  /** `unknown` on a failed check: the chain could not be read in full, so nothing says that it is wrong. */
  export type Check = { name: string; ok: boolean; detail: string; unknown?: "rpc" | "pending" | "missing" | "partial" };
  export function verifyBinding(doc: unknown, opts?: { requireSig?: boolean; requirePq?: boolean; rpc?: string }): Promise<{ ok: boolean; checks: Check[] }>;
  export function verifyBindingDocument(doc: unknown): { ok: boolean; checks: Check[] };
  /** JSON.parse that refuses a repeated key (Error) or a number too big to be read (Error). */
  export function parseReceiptJson(text: string): any;
  export const VERSION: string;
  export const STATEMENT_PREFIX: string;
  export function bytesToBase64(b: Uint8Array): string;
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

declare module "nirium-solana/ledger" {
  type Seen = { tx: string; slot: number; time: string | null; memo: string | null };
  export type LedgerAnswer = {
    status: "not_observed" | "observed" | "unknown";
    reason?: "wrong_network" | "range_not_covered" | "too_many_transactions" | "unreadable_transaction" | "rpc_error";
    detail?: string;
    payment?: Seen & { index: string };
    related: (Seen & { to: string | null; amount: string; asset: string | null; differs: string[] })[];
    relatedComplete: boolean;
    failed: Seen[];
    range: { neededFrom: string; neededBecause: "format" | "since"; fromSlot: number | null; fromTime: string | null; toSlot: number | null; toTime: string | null };
    read: { accounts: string[]; signatures: number };
  };
  export function checkDecisionOnLedger(doc: unknown, o?: { rpc?: string; since?: string | Date; maxPages?: number; maxRelated?: number }): Promise<LedgerAnswer>;
  export type ComparedField = "network" | "from" | "to" | "asset" | "amount" | "nonce" | "resource";
  export type Comparison = {
    relation: "same_attempt" | "same_reference" | "unrelated";
    outcome: string | null;
    attempts: { decision: string; payment: string | null };
    rows: { field: ComparedField; authorized: string; receipt: string | null; chain: string | null; equal: boolean | null }[];
    differs: ComparedField[];
    decision: { ok: boolean; checks: { name: string; ok: boolean; detail?: string }[] };
    payment: { ok: boolean; checks: import("nirium-solana/verify").Check[] };
    tx: { signature: string; read: boolean; slot: number | null; time: string | null };
  };
  export function compareReceipts(decision: unknown, payment: unknown, o?: { rpc?: string }): Promise<Comparison>;
}
