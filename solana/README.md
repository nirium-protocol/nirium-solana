# nirium-solana

Pay and charge with x402 on Solana, refuse a payment before it is signed, and keep a
payer-signed receipt bound to the exact SPL `TransferChecked`.

The chain already shows who paid whom, how much and when. The receipt adds what the chain does
not keep: which order the payment was for and which key declared it. Anyone can check it against
Solana with a public RPC. Part of [Nirium](https://nirium.xyz). Source, tests and the team's
test payments: [nirium-solana](https://github.com/nirium-protocol/nirium-solana).

```bash
npm install nirium-solana
```

```js
import { x402Serve, createX402Fetch, settlementOf, bindReceipt, verifyReceipt, createRulesPolicy, DEVNET } from "nirium-solana";

// Charge for your own API. Runs on your server: Nirium runs nothing in the middle.
app.use(x402Serve({ payTo: "<your wallet>", network: DEVNET, routes: { "GET /data": "$0.01" } }));

// Pay, with a policy: a payment it refuses is never signed.
const pay = createX402Fetch({ signer, network: DEVNET, maxAmountPerPayment: "10000",
  policy: createRulesPolicy({ maxAmount: "10000" }) });
const res = await pay("https://seller.example/data", { headers: { "X-Nirium-Ref": "order-42" } });

// A payer-signed receipt bound to the transfer, and its check against the chain.
const receipt = await bindReceipt({ tx: settlementOf(res).transaction, network: DEVNET, ref: "order-42", signer });
const { ok } = await verifyReceipt(receipt);
```

`signer` is a `@solana/kit` signer for the payer's own key. Networks: Solana devnet and mainnet (mainnet needs `allowMainnet: true`). `x402Serve` needs `express` (4.22.3+ or 5.3.0+) in your
app. Settlement is done by PayAI, an independent x402 facilitator.

| Import | What it is |
|---|---|
| `nirium-solana` | Everything below, from one import: `x402Serve`, `createX402Fetch`, `settlementOf`, `sellerReceiptOf`, `bindReceipt`, `verifyReceipt`, `bindDecision`, `verifyDecision`, `collectDecisions`, `createRulesPolicy`, `checkPayToProof`, `DECISION_CODES`, `attemptOf`, the post-quantum functions and the network constants |
| `nirium-solana/policy` | The pre-sign policy gate (decodes what is about to be signed, asks your policy, signs only on a bound ALLOW) |
| `nirium-solana/policy/rules` | A small reference policy engine: max amount, approval line, allowlists, a refusal code on every DENY/WAIT, and an optional payout-proof check (`payToProof`) |
| `nirium-solana/policy/payto-proof` | `checkPayToProof`: is this payTo one the seller publishes (draft x402 Payout Proofs, DNS and well-known file)? |
| `nirium-solana/receipt` | `bindReceipt` and `verifyReceipt` on their own, without the Express middleware |
| `nirium-solana/decision` | Decision receipts: `bindDecision`, `verifyDecision`, `collectDecisions` (also exported from `nirium-solana`) |
| `nirium-solana/ledger` | From 0.6.0: `checkDecisionOnLedger` (did a refused payment settle anyway?) and `compareReceipts` (what was decided next to what was paid). Also exported from `nirium-solana`. See [ledger check v1](https://github.com/nirium-protocol/nirium-solana/blob/main/docs/ledger-check-v1.md) |
| `nirium-solana/verify` | The receipt verifier as a library. No Node-only code, so it runs in Node and in the browser |
| `nirium-solana/pq` | Post-quantum signature on receipts, devnet only: `pqKeygen`, `registerPqKey`, `attestPq` (also exported from `nirium-solana`) |

Check a receipt from the command line:

```bash
npx -p nirium-solana nirium-verify-svm receipt.json
# a real one to try: our own test transfer on Solana mainnet
curl -sO https://raw.githubusercontent.com/nirium-protocol/nirium-solana/main/evidence/2026-12-10/solana-mainnet-direct-memo-binding.json
npx -p nirium-solana nirium-verify-svm solana-mainnet-direct-memo-binding.json
# with what you received: the seller's receipt and the response body
npx -p nirium-solana nirium-verify-svm receipt.json --seller-receipt seller.json --response-body body.bin
```

Exit code 0 means valid, 1 means a check failed, 2 means bad input, 3 means that nothing failed but the
chain could not be read in full, so this is not an answer.

## What a receipt can carry

Optional fields, the same on every chain Nirium runs on ([receipt extensions v1](https://github.com/nirium-protocol/nirium-solana/blob/main/docs/receipt-extensions-v1.md)):

```js
import { createX402Fetch, settlementOf, sellerReceiptOf, bindReceipt, bindDecision, collectDecisions, createRulesPolicy } from "nirium-solana";

const seen = collectDecisions();
const policy = createRulesPolicy({ maxAmount: "10000", approvalAbove: "5000", payToProof: true, onDecision: seen.onDecision });
const pay = createX402Fetch({ signer: signer, network: DEVNET, maxAmountPerPayment: "10000", policy });

const url = "https://seller.example/data";
const res = await pay(url);                       // throws X402PolicyError when the policy refuses
const body = new Uint8Array(await res.arrayBuffer());

// The payment, with the seller's own receipt and what you received (only their digests go in).
const receipt = await bindReceipt({ tx: settlementOf(res).transaction, network: DEVNET, ref: "order-42", resource: url,
  signer: signer, sellerReceipt: sellerReceiptOf(res), responseBody: body });

// Every decision the policy took, refusals included. A refusal never reaches the chain: this is its only record.
for (const r of seen.records) {
  if (["SIGNED", "DENY", "WAIT"].includes(r.outcome)) { const { doc } = await bindDecision(r, { signer: signer, ref: "order-42" }); }
}
```

- **Attempt id.** With `resource`, the payment receipt gets `payment.attempt`, the same id its decision receipt carries, so "the policy allowed this" and "this transfer paid it" can be joined, and a refused attempt can be shown to have never settled.
- **Refusal codes.** `createRulesPolicy` puts one on every DENY and WAIT, and the decision receipt keeps it (`DECISION_CODES`):

| Code | Outcome | Meaning |
|---|---|---|
| `AMOUNT_OVER_LIMIT` | DENY | above `maxAmount` |
| `NEEDS_APPROVAL` | WAIT | above `approvalAbove`: a person has to approve it |
| `ASSET_NOT_ALLOWED` | DENY | the token is not in `allowAssets` |
| `PAYTO_NOT_ALLOWED` | DENY | the destination is not in `allowPayTo` |
| `PAYTO_MISMATCH` | DENY | the seller publishes payout proofs and this payTo is not in them |
| `FEE_PAYER_NOT_ALLOWED` | DENY | the fee payer is not an allowed facilitator |
| `OTHER` | DENY or WAIT | anything else; see `reason` |

- **The seller's receipt and the response.** `sellerReceiptOf(res)` takes the seller's signed receipt (x402 Offer and Receipt extension) when it sends one, and returns `undefined` when it does not. The receipt holds only digests: keep the seller's receipt and the body, and `verifyReceipt(receipt, { sellerReceipt, responseBody })` or the command line above compares them.
- **Payout proofs (draft).** With `payToProof: true` the policy reads the seller's published payout addresses (draft [x402 Payout Proofs](https://github.com/x402-foundation/x402/issues/4320): DNS TXT at `_x402-payto.<host>` or `https://<host>/.well-known/x402-payto.json`) before signing. Only a mismatch refuses (`PAYTO_MISMATCH`, with where and when it was read); a seller who publishes nothing is never blocked. `checkPayToProof` runs the same check on its own.

## Post-quantum signature (devnet only)

A receipt can also carry an ML-DSA-44 (NIST FIPS 204) signature over the same statement the payer signs.
The payer stores that key once, from its own wallet, in Know Your Quantum, the Solana Foundation's registry
program; the verifier accepts the key only if the registration came before the payment.

```js
import { pqKeygen, registerPqKey, bindReceipt, verifyReceipt, DEVNET } from "nirium-solana";

const pq = pqKeygen();                                       // keep pq.seed safe: it rebuilds the key pair
await registerPqKey({ signer, keys: pq, network: DEVNET });  // once, ever: a finalized record never changes
const receipt = await bindReceipt({ tx, network: DEVNET, ref: "order-42", signer, pqSigner: pq });
const { ok } = await verifyReceipt(receipt, { requirePq: true });
```

`npx -p nirium-solana nirium-verify-svm receipt.json --require-pq` does the same from the command line. It
protects the receipt, not the payment. Limits: the registry is on devnet only, its repository is archived
(checked 16 Dec 2026) and the program is still upgradeable, so its upgrade authority is trusted. There is no
registry on mainnet yet, so a `pq` block on a mainnet receipt fails instead of being ignored.

Receipts are tamper-evident, not tamper-proof, and they do not prove that goods or a service
were delivered. Non-custodial: every key stays with whoever pays or receives. No external audit
yet. Report security problems privately: [SECURITY.md](https://github.com/nirium-protocol/nirium-solana/blob/main/SECURITY.md).

License: Apache-2.0. You can use, change and share this code and its docs. When you share them, changed or not, keep the license and the credit in [NOTICE](https://github.com/nirium-protocol/nirium-solana/blob/main/NOTICE).
