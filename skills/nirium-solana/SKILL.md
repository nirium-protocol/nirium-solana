---
name: nirium-solana
description: >-
  Pay and charge with x402 on Solana in USDC, refuse a payment before it is
  signed, and keep a payer-signed receipt of what each payment was for, bound to
  the exact transfer, with the nirium-solana npm package. Use when the user
  wants to charge AI agents or apps per API call on Solana, give an agent a
  spending limit or an allowlist that is checked before signing, keep a signed
  record of what a USDC payment was for, record a payment that was refused, or
  verify a Nirium receipt from Solana.
license: Apache-2.0
metadata:
  homepage: https://nirium.xyz
  repository: https://github.com/nirium-protocol/nirium-solana
---

# Nirium on Solana: x402 payments with limits and receipts

`nirium-solana` does three things, and each works on its own:

| The user wants | Use |
|---|---|
| To charge for an API, per request | `x402Serve()` on their own server |
| An agent that pays, within limits | `createX402Fetch()` with a policy |
| A signed record of what a payment was for, or why it was refused | `bindReceipt()` or `bindDecision()` |

The chain already shows who paid whom, how much and when. The receipt adds which order it was for and
which key declared it, signed by the payer and bound to one SPL `TransferChecked`.

## Rules for the agent

1. **Start on devnet** (`DEVNET`). Mainnet moves real USDC: ask the user first. The payer refuses
   mainnet unless you pass `allowMainnet: true`.
2. **Never print, log or commit a key.** Load it from the environment.
3. **Always set a limit.** `maxAmountPerPayment` is in atomic units: `"10000"` is 0.01 USDC.
4. **No personal data in `ref` or `note`.** They are written in the receipt as plain text.

## Set up

Needs Node.js 20 or later.

```bash
npm install nirium-solana express @solana/kit
```

Set `PAYER_KEYPAIR` (path to the payer's keypair JSON file) and `PAY_TO` (the seller's wallet). The payer needs devnet USDC, free from [faucet.circle.com](https://faucet.circle.com). It needs no
SOL: the facilitator pays the fee. **`PAY_TO` must already have a USDC token account**; receiving
devnet USDC once creates it.

## Charge for an API

```js
// seller.mjs
import express from "express";
import { x402Serve, DEVNET } from "nirium-solana";

const app = express();
app.use(x402Serve({ payTo: process.env.PAY_TO, network: DEVNET, routes: { "GET /data": "$0.01" } }));
app.get("/data", (req, res) => res.json({ ok: true }));
app.listen(3000);
```

It runs on the user's server and USDC goes straight to `PAY_TO`; Nirium receives nothing. Payments
settle through PayAI, an independent facilitator, by default. If it is down, paid routes answer 503
and the rest of the app keeps working.

## Pay with a limit, and keep a receipt

```js
// pay.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { createX402Fetch, createRulesPolicy, settlementOf, bindReceipt, verifyReceipt, DEVNET } from "nirium-solana";

const signer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(process.env.PAYER_KEYPAIR, "utf8"))));
const network = DEVNET;
// The facilitator pays the network fee. Only accept its published fee payers.
const { signers } = await (await fetch("https://facilitator.payai.network/supported")).json();
const allowFeePayers = signers["solana:*"];
const pay = createX402Fetch({
  signer, network, maxAmountPerPayment: "10000",
  policy: createRulesPolicy({ maxAmount: "10000", allowPayTo: [process.env.PAY_TO], allowFeePayers }),
});

const url = "http://localhost:3000/data";
const res = await pay(url, { headers: { "X-Nirium-Ref": "order-42" } });
const tx = settlementOf(res)?.transaction;
if (!tx) throw new Error(`Nothing settled (HTTP ${res.status})`);

const receipt = await bindReceipt({ tx, network, ref: "order-42", resource: url, note: "October report", signer });
writeFileSync("receipt.json", JSON.stringify(receipt, null, 2));
console.log((await verifyReceipt(receipt)).ok); // true
```

The `X-Nirium-Ref` header is written on-chain as the Memo, in public. Use an order number, never
personal data.

For a USDC transfer that was not an x402 payment, pass `mode: "direct"` to `bindReceipt()` with the
transfer's signature. The signer must be the wallet that authorized it.

## Record a payment that was refused

A refused payment is never signed, so the chain has no trace of it. The payer can sign a receipt of
the decision instead:

```js
// refuse.mjs
import { readFileSync } from "node:fs";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { createX402Fetch, createRulesPolicy, collectDecisions, bindDecision, verifyDecision, DEVNET } from "nirium-solana";

const signer = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(process.env.PAYER_KEYPAIR, "utf8"))));
const seen = collectDecisions();
const pay = createX402Fetch({
  signer, network: DEVNET, maxAmountPerPayment: "10000",
  policy: createRulesPolicy({ maxAmount: "5000", onDecision: seen.onDecision }), // the price is 10000
});

await pay("http://localhost:3000/data").catch((e) => console.log(e.name));
const denied = seen.records.find((r) => r.outcome === "DENY");
const { doc } = await bindDecision(denied, { signer, ref: "order-43", note: "Over the limit" });
console.log((await verifyDecision(doc)).ok); // true
```

To ask a person above an amount, add `approvalAbove: "5000"` to the rules. The outcome is then `WAIT`,
and nothing is signed.

## Verify a receipt

Anyone can, with a public RPC and no account:

```bash
npx -y -p nirium-solana nirium-verify-svm receipt.json
```

It prints one line per check and `RESULT: VALID` or `RESULT: INVALID`. It exits `0` when valid, `1`
when a check fails, `2` on bad input and `3` (`RESULT: NOT CHECKED`) when the chain could not be read,
so it works in CI. This command checks payment receipts. For a refusal, use `verifyDecision()` as above.

In a browser: [nirium.xyz/solana/explorer](https://nirium.xyz/solana/explorer).

## Common mistakes

| What happens | Why | Fix |
|---|---|---|
| Paid routes answer 503 | The facilitator is down or rejected the setup | Read the hint in the response body |
| The payment is refused with no signature | The policy answered DENY or WAIT | Read the outcome with `onDecision`. Do not raise the limit without asking the user |
| 503 even though PayAI is up | `PAY_TO` has no USDC token account | Send it any amount of that network's USDC first |
| The policy refuses a payment within the limit | The fee payer is not on `allowFeePayers` | Load the list from the facilitator, as above |
| `bindReceipt` waits several seconds | It waits for the transaction to be finalized | Expected |
| The receipt is INVALID after an edit | Every field is covered by the signature | Bind a new receipt for the same transaction |

## What to tell the user

- A receipt shows what the payer declared and which transfer it belongs to. It does not prove delivery,
  or that the declaration is true.
- The policy is a check before signing, not a security boundary: code that holds the key can sign
  without it.
- Published runs are Nirium's own tests, not customer usage. There is no external audit.
- They are responsible for the rules that apply to what they charge for.

## More

- **Post-quantum signature.** Devnet only, and registering the key is permanent for that wallet. Read
  the limits in [payment-binding-v1.md](https://github.com/nirium-protocol/nirium-solana/blob/main/docs/payment-binding-v1.md)
  before suggesting it.
- Receipt format: [docs/payment-binding-v1.md](https://github.com/nirium-protocol/nirium-solana/blob/main/docs/payment-binding-v1.md).
  Refusals: [docs/decision-receipt-v1.md](https://github.com/nirium-protocol/nirium-solana/blob/main/docs/decision-receipt-v1.md).
- What has been run on each network: [README status table](https://github.com/nirium-protocol/nirium-solana#status).
