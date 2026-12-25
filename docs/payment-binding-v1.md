# nirium-payment-binding-v1

A receipt that binds a signed statement to one specific on-chain transfer. It is the same document
shape Nirium Audit Trail already uses (`record` + `agent`), so existing Audit Trail verifiers
compute the same hash.

## Document

```json
{
  "version": "nirium-payment-binding-v1",
  "content_sha256": "<sha256 hex of canonical(record)>",
  "record": {
    "labels": ["selftest"],
    "payment": {
      "amount": "10000",
      "asset": "<SPL mint | ERC-20 address>",
      "decimals": 6,
      "from": "<payer wallet>",
      "locator": { "index": 2, "kind": "svm-top-level-ix", "txVersion": 0 },
      "network": "<CAIP-2, e.g. solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1 or eip155:43113>",
      "to": "<payTo wallet>",
      "tx": "<Solana signature | 0x EVM tx hash>",
      "x402": { "nonce": "<Memo text | EIP-3009 nonce>", "resource": "<paid URL>", "scheme": "exact" }
    },
    "purpose": { "note": "<short, no personal data>", "ref": "<order reference>" }
  },
  "agent": {
    "alg": "ed25519-solana | eip191-secp256k1",
    "key": "<payer wallet>",
    "signature": "<base64 | 0x hex>",
    "statement": "nirium-audit-v1:<content_sha256>"
  },
  "network": "<same as record.payment.network>"
}
```

- A direct transfer (not an x402 payment: a wallet send, a backend paying a supplier, Solana Pay)
  has no `x402` block. On Solana it carries `"memo"` instead: the exact text of the transaction's
  top-level Memo, or `null` when the transaction has no Memo. A receipt has `x402` or `memo`, never
  both. Direct receipts are Solana only for now.
- On EVM, `locator` is `{ "index": <logIndex>, "kind": "evm-log" }`. `logIndex` is the log's index
  within the block, as returned by `eth_getLogs` and transaction receipts.
- `canonical(record)`: keys sorted recursively, no whitespace, strings as `JSON.stringify` writes
  them. Producers build `record` already in that order, so `JSON.stringify(record)` gives the same
  bytes.
- Amounts are strings in atomic units (`"10000"` is 0.01 USDC).
- The payer signs. Verifiers require `agent.key == record.payment.from`.

## What a verifier checks

Solana (`getTransaction`, `finalized`, `maxSupportedTransactionVersion: 1`, `jsonParsed`):

1. The transaction exists, is finalized and has no error; its version equals `locator.txVersion`.
2. The top-level instruction at `locator.index` is a Token or Token-2022 `transferChecked`.
3. Its mint, amount and decimals equal the receipt; its authority equals `from`; its destination
   is the associated token account of `to` for that mint and token program.
4. x402 receipt: there is one Memo instruction whose text equals `x402.nonce`. Direct receipt with
   a `memo` string: there is one Memo instruction with exactly that text. Direct receipt with
   `memo: null`: there is no top-level Memo instruction.
5. The record hash matches `content_sha256`, and `agent.signature` is a valid ed25519 signature by
   `agent.key` over `agent.statement`.

EVM (`eth_getTransactionReceipt`):

1. Status is success and the RPC chain id matches `network`.
2. The log at `locator.index` was emitted by `asset`, is a `Transfer`, and its from, to and value
   equal the receipt. The transaction's own `to` is not used: facilitators may settle in a batch.
3. The same receipt has an `AuthorizationUsed(from, x402.nonce)` log emitted by `asset`.
4. The record hash matches `content_sha256`, and the EIP-191 signer of `agent.statement` is `from`.

## Optional post-quantum signature (Solana devnet)

```json
"pq": {
  "alg": "ml-dsa-44",
  "key": "<base64 public key, 1312 bytes>",
  "signature": "<base64 signature, 2420 bytes>"
}
```

ML-DSA-44 (NIST FIPS 204), pure, empty context, over the bytes of `agent.statement`. It goes next to
`agent`, never instead of it, and outside `record`, so `content_sha256` does not change. Nirium
receipts on Stellar and EVM chains use ML-DSA-65; Solana uses 44 because that is the ML-DSA
parameter set its registry stores.

The key is tied to the payer by [Know Your Quantum](https://github.com/solana-foundation/know-your-quantum),
a registry program by the Solana Foundation (devnet: `kyqg5nUcw7mZP8zR9omdRn4efvk9HsHkZFYJe51WPtn`).
The wallet stores its post-quantum public key with a signature by that key naming the wallet, and a
finalized record cannot change. A verifier checks:

1. `pq.signature` is valid for `pq.key` over `nirium-audit-v1:<content_sha256>`.
2. The record at PDA `["pq", payment.from, [0]]` is owned by the program, finalized, names
   `payment.from`, and its own signature is valid for this cluster.
3. The registered key is `pq.key`, and it was finalized in a slot before the payment's slot. Someone
   who forges the payer's ed25519 key later cannot register a key for an older payment.

`pq` is always checked when present, so a bad one makes the receipt INVALID. `--require-pq`
(`requirePq`) also fails a receipt without it: the block is outside the hash, so whoever holds the
receipt can remove it.

Limits:

- It protects the receipt, not the payment. The payment is still authorized with ed25519.
- Devnet only. The registry is not on mainnet, and a `pq` block on a mainnet receipt fails.
- The Know Your Quantum repository is archived (read-only, checked on 16 Dec 2026), so do not expect
  it on mainnet. The program still runs on devnet. The registry announced for Solana mainnet is
  [`pq-key-registry`](https://github.com/solana-program/pq-key-registry), which has no program ID yet
  and stores a Merkle root instead of the key. Supporting it will need a Merkle proof in the receipt.
- A wallet has one ML-DSA-44 record, for good, and Know Your Quantum is meant for a future migration of
  the wallet itself. Its `kyq` tool derives that key from the wallet. Registering any other key takes
  the only slot, so use a wallet made for payments, and keep the seed.
- The registry program is still upgradeable, so its upgrade authority is trusted until that changes.
  Neither it nor this code has had an external audit that we know of.

## Optional fields (receipt extensions)

Inside `record`, covered by `content_sha256`, checked when present
([receipt-extensions-v1.md](receipt-extensions-v1.md)); the version string does not change:

- `payment.attempt`: the id of this payment attempt, equal to `intent.attempt` in its decision
  receipt. x402 receipts with `x402.resource` only. `bindReceipt` adds it.
- `seller`: `{ format, sha256 }` of the seller's own signed receipt (x402 Offer and Receipt
  extension), when the seller sent one. Pass it to `bindReceipt({ sellerReceipt })`.
- `response`: `{ sha256 }` of the body the payer received. Pass it as `bindReceipt({ responseBody })`.

`canonical(record)` is RFC 8785 (JCS); values it cannot represent are refused.

## What it does not prove

The chain proves the transfer. The receipt adds which key declared it and what it was for (`purpose`).
It does not prove that the goods or service were delivered.
