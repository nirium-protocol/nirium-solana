// Finds the Solana wallets installed in this browser (Wallet Standard) and asks one to sign text.
// Only two features are used: connect and signMessage. This file never asks for a transaction.

export type Account = { address: string };
export type Wallet = {
  name: string; icon?: string; accounts: readonly Account[];
  features: Record<string, any>;
};
export type WalletProblem = "rejected" | "different-bytes" | "no-account" | "wallet";
export class WalletError extends Error {
  kind: WalletProblem;
  constructor(kind: WalletProblem, message: string) { super(message); this.kind = kind; }
}

const CONNECT = "standard:connect";
const SIGN = "solana:signMessage";

/** Calls back with every wallet that can sign Solana messages, now and as they appear. */
export function watchWallets(onChange: (wallets: Wallet[]) => void, target: EventTarget = window): () => void {
  const found = new Set<Wallet>();
  const emit = () => onChange([...found]);
  const register = (...wallets: Wallet[]) => {
    const mine = wallets.filter((w) => w?.features?.[CONNECT] && w.features[SIGN]);
    mine.forEach((w) => found.add(w));
    if (mine.length) emit();
    return () => { mine.forEach((w) => found.delete(w)); emit(); };
  };
  const api = Object.freeze({ register });
  const onRegister = (e: Event) => (e as CustomEvent<(a: typeof api) => void>).detail(api);
  target.addEventListener("wallet-standard:register-wallet", onRegister);
  target.dispatchEvent(Object.assign(new Event("wallet-standard:app-ready"), { detail: api }));
  return () => target.removeEventListener("wallet-standard:register-wallet", onRegister);
}

/** Wallets report "the person said no" in different ways; code 4001 and these words cover it. */
const asWalletError = (e: unknown) => {
  if (e instanceof WalletError) return e;
  const m = String((e as Error)?.message ?? e);
  return new WalletError((e as { code?: number })?.code === 4001 || /reject|denied|cancel|declin|closed/i.test(m) ? "rejected" : "wallet", m);
};

export async function connect(wallet: Wallet): Promise<readonly Account[]> {
  try {
    const { accounts } = await wallet.features[CONNECT].connect();
    if (!accounts?.length) throw new WalletError("no-account", "the wallet shared no account");
    return accounts;
  } catch (e) { throw asWalletError(e); }
}

/**
 * The account as the signer bindReceipt() takes. A wallet may add a prefix before it signs (hardware
 * wallets do): that signature would not be over the receipt's text, so it is refused here.
 */
export function signerOf(wallet: Wallet, account: Account) {
  return {
    address: account.address,
    async signMessages(messages: { content: Uint8Array }[]): Promise<Record<string, Uint8Array>[]> {
      return Promise.all(messages.map(async ({ content }) => {
        let out: { signedMessage: Uint8Array; signature: Uint8Array };
        try { [out] = await wallet.features[SIGN].signMessage({ account, message: content }); } catch (e) { throw asWalletError(e); }
        const signed = Uint8Array.from(out.signedMessage);
        if (signed.length !== content.length || signed.some((b, i) => b !== content[i])) throw new WalletError("different-bytes", "the wallet signed other bytes");
        return { [account.address]: Uint8Array.from(out.signature) };
      }));
    },
  };
}
