# Evidence

Every payment here was made by the team to test the flow. They are labeled `selftest` and are
**not usage**. The mainnet payment used a cent from the team's own funds. Each receipt can be
checked by anyone with the verifier and a public RPC:

```bash
cd solana && npm ci && node verify-svm-receipt.mjs ../evidence/2026-11-26/solana-devnet-binding.json
cd solana && npm ci && node verify-svm-receipt.mjs ../evidence/2026-11-26/solana-mainnet-binding.json
```

| Date (UTC) | Network | Transaction | Locator | Amount | Receipt | Verifier |
|---|---|---|---|---|---|---|
| 2026-11-26 15:00 | Solana devnet | [`2uyixpix…bWwj`](https://explorer.solana.com/tx/2uyixpix6haUfxhzRfMNkFJJaTxngKJ7WNqMLLRQL4vee6MzME5Jwmrg82p7gdbfDq1ds6hw7Lq9tiEL5foZbWwj?cluster=devnet) | top-level ix 2, tx v0, Memo = order ref | 0.01 USDC | `2026-11-26/solana-devnet-binding.json` | VALID, payer-signed |
| 2026-11-27 02:22 | **Solana mainnet** | [`mqmFD1ht…om3`](https://explorer.solana.com/tx/mqmFD1htyEEDByPM1YEVMuN7pKPo14qadSzobqCijv38o6nQUx4K8cgVQxjeBbuMaB27kd1B8sSqeRu8MwCdom3) | top-level ix 2, tx v0, Memo = order ref | 0.01 USDC | `2026-11-26/solana-mainnet-binding.json` | VALID, payer-signed |

Both were x402 `exact` payments settled by the PayAI facilitator. On mainnet, PayAI was the fee
payer, so the payer needed no SOL; balances read on-chain moved payer 0.50 → 0.49 USDC and payTo
0.05 → 0.06 USDC. The order reference was set as the x402 `extra.memo`, so it is written on-chain
in the Memo instruction next to the transfer. The devnet receipt was also checked against altered
copies of itself (amount, instruction index, receiver, memo, an edited `purpose`, an altered
signature): every altered copy failed for the expected reason.

## Pre-sign policy on devnet

Three runs of `solana/policy/demo-pay.mjs` against the same 0.01 USDC resource, through PayAI on
devnet. The payer's USDC balance was read on-chain before and after each run.

| Policy | Outcome | Signed | Sent to the seller | Payer balance (USDC) |
|---|---|---|---|---|
| max 5000 | DENY ("amount 10000 above limit 5000") | no | no | 19.99 → 19.99 |
| max 20000, approval above 5000 | WAIT ("needs approval") | no | no | 19.99 → 19.99 |
| max 10000, payTo allowlisted | ALLOWED, SIGNED | yes | yes: [`4mPSGLf2…KQtv`](https://explorer.solana.com/tx/4mPSGLf258vyCxkTB9xx7ZjJB1NJurwXy4pHh6LAzzmLNGCo15RACkNq4ExmYdzzcTFLeyTmZwxdx4cFNKiBKQtv?cluster=devnet) | 19.99 → 19.98 |

The ALLOW payment has its own payer-signed receipt, `2026-11-26/solana-devnet-policy-allow-binding.json`,
VALID. A refused payment leaves nothing on-chain by design: nothing was signed.

## SDK on devnet

`solana/sdk/examples/selftest.mjs` in one run: a seller charging with `x402Serve`, a buyer paying
with `createX402Fetch` under a rules policy that only allows PayAI's published fee payers (ALLOWED,
SIGNED), the order ref sent as `X-Nirium-Ref` and written on-chain as the Memo, PayAI settling, and
a payer-signed receipt from `bindReceipt` checked with `verifyReceipt`.

| Date (UTC) | Network | Transaction | Locator | Amount | Receipt | Verifier |
|---|---|---|---|---|---|---|
| 2026-11-27 | Solana devnet | [`hfwT3Fqp…Bn7`](https://explorer.solana.com/tx/hfwT3FqpmG5qfA2GkBVT2EbEHfjoFLidwrXPwSm1M6vMmT71K4M24q3VS4zXmCVbPPY1NAWA7JqLL7Ma8asBAn7?cluster=devnet) | top-level ix 2, tx v0, Memo = `selftest-2026-11-26-sol-sdk-01` | 0.01 USDC | `2026-11-26/solana-devnet-sdk-binding.json` | VALID, payer-signed (27 checks) |

## x402 market

One paid query to the Solana market (`solana/market`) on devnet, bought with the SDK under a
policy that only allows PayAI's published fee payers (ALLOWED, SIGNED), with the order ref written
on-chain as the Memo and a payer-signed receipt.

| Date (UTC) | Network | Transaction | Locator | Amount | Receipt | Verifier |
|---|---|---|---|---|---|---|
| 2026-11-27 | Solana devnet | [`3H338d41…Puv2`](https://explorer.solana.com/tx/3H338d41hPn5zTRc8N8G8H84QJiXGCpUFEWizZSCaZ8jyuXAqnZ2XjNZjrdGuBDaqT23S35LqqiBz28TPAMyPuv2?cluster=devnet) | top-level ix 2, tx v0, Memo = `selftest-2026-11-26-sol-market-01` | 0.01 USDC | `2026-11-26/solana-devnet-market-binding.json` | VALID, payer-signed (27 checks) |

Team self-test with test tokens. The market was devnet-only at the time; it moved to mainnet later (next section).

## x402 market on Fly (testnet, then mainnet)

The market runs on Fly at [`https://nirium-market-solana.fly.dev`](https://nirium-market-solana.fly.dev/v1/market/info). First a paid query on
testnet through the public URL, then the config switched to mainnet with a payTo created for the
market only (`AD4aGC5SEe7ZMXB36TtvuL52WgNSYHnokEhWh4GUGF9m`) and one purchase made by the team. The mainnet purchase was made from
`Gm3XXXKx…oBG` (team self-test wallet) with the **published npm package** (`nirium-solana@0.1.0`), under a policy that only
allowed this payTo and at most 0.01 USDC (ALLOWED, SIGNED). The market's payTo balance read
on-chain went 0.02 → 0.03 USDC.

| Date (UTC) | Network | Transaction | Locator | Amount | Receipt | Verifier |
|---|---|---|---|---|---|---|
| 2026-11-27 | Solana devnet | [`5VUzeCmw…8wUn`](https://explorer.solana.com/tx/5VUzeCmwqvfTuyuB6gTR1UKh7XbpS5erCgH3SminfmepUDE6ngYoTkXVZfmC5e96TwaJDqZZc43oWepqvQme8wUn?cluster=devnet) | top-level ix 2, tx v0, Memo = `selftest-2026-11-27-sol-market-fly-01` | 0.01 USDC | `2026-11-27/solana-devnet-market-fly-binding.json` | VALID, payer-signed (27 checks) |
| 2026-11-27 | **Solana mainnet** | [`5wTXAGK7…5RrQ`](https://explorer.solana.com/tx/5wTXAGK7svVMLznSCFQeaZsLvdqZVDr2mTW63XKA6kpmhxbXcYVFQrS2gwHfv8HhARnkbyJmMP2uDwAAsx6p5RrQ) | top-level ix 2, tx v0, Memo = `selftest-2026-11-27-sol-market-mainnet-01` | 0.01 USDC | `2026-11-27/solana-mainnet-market-binding.json` | VALID, payer-signed (27 checks) |

Both are team self-tests: the mainnet sale was paid with team funds and is **not** a customer
sale or usage. From now on, a sale to this payTo from anyone else is income for Nirium.

## Decision receipts (Solana devnet, 27 Nov 2026)

`2026-11-27/`: solana-devnet-decision-deny.json, solana-devnet-decision-wait.json. The pre-sign policy refused a $0.01 x402 payment twice, once as DENY
(limit $0.005) and once as WAIT (above $0.005 needs a person). Nothing was signed or sent, so there
is no transaction; each refusal has a receipt signed by the payer (`nirium-decision-v1`, format in
`docs/decision-receipt-v1.md`), checked with `verifyDecision` (10 of 10). Team self-test with test
tokens, not usage.

```bash
NIRIUM_PAYER_KEYPAIR=<path> PAY_TO=<wallet> node solana/sdk/examples/decision-selftest.mjs --ref selftest-2026-11-27-sol-decision
```

Both were anchored on the Nirium testnet node on 27 Nov 2026 and are the same documents as the
files above (same `content_sha256`): DENY [`QmT4qw5QpF2ffB2o1BQcpbGQDG8gRuu7bzDJqFhPU1VUkb`](https://nirium.xyz/verify?cid=QmT4qw5QpF2ffB2o1BQcpbGQDG8gRuu7bzDJqFhPU1VUkb), WAIT
[`QmWccVYqxr7SUrZiaF5RQur6og8eBirKnGYrXivD9d25w3`](https://nirium.xyz/verify?cid=QmWccVYqxr7SUrZiaF5RQur6og8eBirKnGYrXivD9d25w3). On 28 Nov 2026 both were checked again with the published npm
package `nirium-solana@0.3.0`, the first version that exports `nirium-solana/decision`: `verifyDecision`
passes 10 of 10 on each, and a copy with the outcome changed to ALLOWED, or with a different amount,
fails.

```bash
npm i nirium-solana@0.3.0
node --input-type=module -e "import { verifyDecision } from 'nirium-solana/decision'; const doc = await (await fetch('https://nirium.myfilebase.com/ipfs/QmT4qw5QpF2ffB2o1BQcpbGQDG8gRuu7bzDJqFhPU1VUkb')).json(); console.log((await verifyDecision(doc)).ok)"
```

## Direct transfers (no x402) on devnet, 2026-12-09

`solana/sdk/examples/direct-selftest.mjs`: the payer sends USDC straight to the payTo wallet (no x402,
no facilitator), then `bindReceipt({ mode: "direct" })` binds a payer-signed receipt to that exact
transfer. Another team wallet paid the network fee, to show a sponsored fee; the payer still signed
as the transfer authority. Test tokens only.

| Network | Transaction | Memo | Amount | Receipt | Verifier |
|---|---|---|---|---|---|
| Solana devnet | [`ArJCzs1Y…aRn`](https://explorer.solana.com/tx/ArJCzs1YT53DvmVNJ95j4vcvtQtAagpMEerZfZ1EaLrivJLurSoYJacgJaTBXYAYzmiWrqYgpwQo4JxhEa1maRn?cluster=devnet) | `selftest-2026-12-09-sol-direct-01` | 0.01 USDC | `2026-12-09/solana-devnet-direct-memo-binding.json` | VALID, payer-signed |
| Solana devnet | [`5WGuxzN2…JqR`](https://explorer.solana.com/tx/5WGuxzN2GGHxTaEqu78sRCBCEYmsh8wzZH3pofRnXbabyCA3XYhjcXZz29Jq7BtUsx4eKZrYkh1Kd7x6ZrLhTJqR?cluster=devnet) | none (`"memo": null`) | 0.01 USDC | `2026-12-09/solana-devnet-direct-nomemo-binding.json` | VALID, payer-signed |

Altered copies of the first receipt failed for the expected reason (amount: hash, transfer amount
and balance delta; memo: hash and Memo text). The published `nirium-solana@0.3.1` verifier refuses a
direct receipt as bad input (`missing record.payment.x402.nonce`) instead of passing it.

## Direct transfers (no x402) on mainnet, 2026-12-10

The same example on Solana mainnet, with the team's own USDC from one team wallet to another, 0.01
USDC each. The payer paid its own network fee (5000 lamports each). Balances read on-chain: payer
0.48 → 0.46 USDC, payTo 0.06 → 0.08 USDC. Self-tests, not usage.

| Date (UTC) | Transaction | Memo | Amount | Receipt | Verifier |
|---|---|---|---|---|---|
| 2026-12-10 12:40:59 | [`5uZK4W6a…XRWn`](https://explorer.solana.com/tx/5uZK4W6a6F9HWcY5T2LANqQdoob9psMj1EaWx58juofLuZfrLY7VUCNaEoowPE5PLYM9nhNQ4EkRoJPCc6AXXRWn) | `selftest-2026-12-10-sol-direct-01` | 0.01 USDC | `2026-12-10/solana-mainnet-direct-memo-binding.json` | VALID, payer-signed |
| 2026-12-10 12:41:04 | [`5cqyTtPg…2dpQk`](https://explorer.solana.com/tx/5cqyTtPg9E4JLSKoHmik2E1NCf5NS6n1AjeqTQiCBbKs4TijrdLArhtJRKBBzqj2qP1XV34pgegSRBtDvMc2dpQk) | none (`"memo": null`) | 0.01 USDC | `2026-12-10/solana-mainnet-direct-nomemo-binding.json` | VALID, payer-signed |

A copy of the first receipt with the amount changed failed (hash, transfer amount, balance delta).

## Receipt with a post-quantum signature on devnet, 2026-12-16

`solana/sdk/examples/pq-selftest.mjs`, run from this repo. The payer registered an ML-DSA-44 key in
Know Your Quantum (the Solana Foundation's registry program, devnet), paid 0.01 test USDC with x402
through PayAI, and signed the receipt twice: ed25519 and ML-DSA-44. Another team wallet paid the
record's rent and fees. Self-test with test tokens, not usage.

| What | On devnet |
|---|---|
| Registry record | [`GACEMbmQ…mNAi`](https://explorer.solana.com/address/GACEMbmQSUQFgNPghsCu9NmSyFcC15UDBfRtvnjmmNAi?cluster=devnet), finalized in slot 533639003 |
| Registration, last of 7 transactions | [`5o2VFk6C…MPfE`](https://explorer.solana.com/tx/5o2VFk6CbgmmMem64yN5cq8xZmk9yYGE5o5G4mXVz97Xe6THUoVoibZm9m5BGLysvnCpb189bPHhCJ3SLSC9MPfE?cluster=devnet) |
| Payment | [`5WmdcNVT…3vjS`](https://explorer.solana.com/tx/5WmdcNVT6tuaDycLBTdh5gq546bGBsahPqcWQBywpRyDLfWHfLnbxVoKooBhmBhANsHS3rgP7xoBTz4epbZT3vjS?cluster=devnet), slot 533639012, 0.01 USDC |

| File in `2026-12-16/` | Result | Why |
|---|---|---|
| `solana-devnet-pq-binding.json` | VALID with `--require-pq` (29 checks) | |
| `solana-devnet-pq-tampered-signature.json` | INVALID | one byte of the ML-DSA signature changed |
| `solana-devnet-pq-other-key.json` | INVALID | a correct ML-DSA signature, by a key the payer never registered |
| `solana-devnet-pq-registered-after.json` | INVALID | the registered key on the team's 9 Dec payment, made before the registration |

The same receipt without `pq` passes by default and fails with `--require-pq`.

Checked with code that is not ours: the record passes `verifyRecord` of the Solana Foundation's
TypeScript client (commit `b5b6f27`), and the receipt's ML-DSA-44 signature verifies in OpenSSL 3.5.8
(Node 24 `node:crypto`), which also rejects the altered copy.

```bash
cd solana && npm ci
node verify-svm-receipt.mjs ../evidence/2026-12-16/solana-devnet-pq-binding.json --require-pq
```

## One post-quantum key for the payment and the receipt, on Edgenet, 2026-12-23

`solana/experiments/edgenet/selftest.mjs`. Edgenet is Solana's public post-quantum test cluster. The
payer has only an ML-DSA-44 key: that key paid the fee, sent 0.01 test SOL with a Memo and signed the
receipt. It is a plain transfer, not x402, between two throwaway wallets made by the script. A team
self-test with test tokens, not usage.

| What | On Edgenet |
|---|---|
| Payment | `4bfbe383fc5aacd1a0ea0b21eafeb31905107582678429c49cdffe03aad47d18`, slot 102709, 3,967 bytes |
| Cluster | genesis starts with `AE5oKD8UMTERYvmqBFaUepp6YFXUHzae` |
| Receipt | `2026-12-23/solana-edgenet-pq-only.json`, every check passed offline and against the cluster |
| What the cluster answered | `2026-12-23/solana-edgenet-pq-only.rpc.json`, our copy |

Edgenet gets wiped, so the payment will stop being findable there. The receipt carries the signed
transaction: both signatures can still be checked, but not that the payment landed. OpenSSL (Node 24
`node:crypto`) accepts both signatures too.

## A decision and what happened after it, on devnet, 2026-12-23

`solana/sdk/examples/ledger-selftest.mjs`. Two payments, each with the decision that came before it.
Team self-tests with test tokens between two wallets of the team, not usage.

| Files (`2026-12-23/solana-devnet-…`) | What happened | What the checks answer |
|---|---|---|
| `held-wait.json`, `held-allowed.json`, `held-payment.json` | $0.01 held for a person, then approved and paid with the same reference | the held payment is `observed`; `same_attempt`, nothing differs |
| `price-deny.json`, `price-payment.json` | $0.01 refused; the seller lowered the price and $0.005 was paid with the same reference | the refused payment is `not_observed`; `same_reference`, only the amount differs |

A first run stopped halfway and left one more payment with the reference
`selftest-2026-12-23-sol-ledger-held`; it has no receipt here.

```bash
cd solana && npm ci
node verify-svm-receipt.mjs ../evidence/2026-12-23/solana-devnet-price-deny.json --ledger --compare ../evidence/2026-12-23/solana-devnet-price-payment.json
```
