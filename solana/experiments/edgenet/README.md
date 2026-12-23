# One post-quantum key for the payment and the receipt (experiment)

On Solana today a wallet signs with ed25519. A Nirium receipt can add an ML-DSA-44 signature, but
that only protects the receipt, and the reader needs a registry to know whose key it is.

[Edgenet](https://edgenet.solana.com), Solana's public post-quantum test cluster, already accepts
wallets that have only an ML-DSA-44 key ([SIMD-0759](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0759-typed-transaction-signers.md)).
Their address is a hash of that key. So here:

- one ML-DSA-44 key signs the payment and the receipt, with no ed25519 signature from the payer;
- the receipt needs no registry, because the key hashes to the paying address;
- the receipt carries the signed transaction, so both signatures can still be checked after the
  cluster is wiped.

```bash
cd solana && npm ci
node experiments/edgenet/verify.mjs ../evidence/2026-12-23/solana-edgenet-pq-only.json --offline
node experiments/edgenet/selftest.mjs <out-dir>   # makes a new payment with throwaway wallets
```

## What it does not show

- **It is a plain SOL transfer with a Memo, not an x402 payment.**
- `--offline` proves the payer signed this payment and this receipt. It cannot prove the payment
  landed. Only the cluster can, and Edgenet gets wiped. `solana-edgenet-pq-only.rpc.json` is our copy
  of what it answered.
- A signature says which key signed, not who holds it.
- Edgenet is a test cluster with test tokens. Mainnet does not accept these wallets yet, and the
  transaction format can still change.
- It is not in the npm package, and it is not the receipt format the package uses.
