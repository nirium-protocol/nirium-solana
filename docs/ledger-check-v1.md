# Decision receipts and the chain

A decision receipt (`decision-receipt-v1.md`) says what a payer's policy decided about one payment.
It cannot say what happened afterwards. These two read-only checks answer that from the chain. They
live in `solana/sdk/ledger.mjs` and add nothing to any receipt.

## 1. Did the payment settle anyway? `checkDecisionOnLedger(decision)`

The decision is checked first: a receipt that does not verify, or a hash-only one, gives no answer.
Then the payer's history is read, looking for a finalized payment with the same payer, payee, asset
and amount, whose Memo is the attempt's `nonce`.

| `status` | Meaning |
|---|---|
| `observed` | That payment exists. `payment` has its transaction, slot, time and instruction |
| `not_observed` | It does not appear in the range that was read, and that range is stated |
| `unknown` | It was not found, and the range could not be read in full. `reason` says why |

`observed` is not an accusation: a payment held for a person (`WAIT`) and approved later is observed.

**The range.** `range.toSlot` is the last finalized slot, taken before the history is read.
`range.fromSlot` is the first block the node says it keeps. A decision receipt has no date, so by
default the node's history must reach back to 27 Nov 2026, the day this format was first published:
no receipt in it can be older. If you know when the decision was made, pass `since`: only that part is
needed, and an earlier payment does not count.

**Reasons for `unknown`:** `wrong_network` (the node serves another cluster), `range_not_covered`
(its history starts too late, or `since` is in the future), `too_many_transactions` (more than
`maxPages` pages of 1,000 for one address), `unreadable_transaction` (a candidate could not be read, or
the node left part of it out), `rpc_error` (also a node that has not reached `range.toSlot` yet). Many public mainnet nodes keep only the last days, and answer `unknown` for older
decisions.

**`related`** lists similar payments with the terms that change in `differs`: the same reference with
other terms, or the same payer paying the same payee with another reference. They never count as a
match. It is a short list; `relatedComplete` says whether it is all of them. **`failed`** lists
transactions with the same reference that failed on chain and moved no money.

**What it does not cover:**

- another wallet of the same payer, or another network;
- slots after `range.toSlot`;
- the paid URL (`resource`), which never reaches the chain: two attempts with the same reference and
  the same terms look the same there;
- a payment without the Memo, which appears in `related` at most;
- a payment made by a delegate from a token account that is not the payer's associated one;
- the node itself: the answer is only as good as the node that gave it. Ask another one to compare.

## 2. Authorized next to paid: `compareReceipts(decision, payment)`

Verifies both receipts, the payment one against the chain, and returns one row per term: what the
policy was asked to authorize, what the payment receipt states and what the transfer on chain shows.
`differs` compares the first with the last.

| `relation` | When |
|---|---|
| `same_attempt` | Both give the same attempt id (`receipt-extensions-v1.md` §2) |
| `same_reference` | Same payer, network and reference, but some term changed |
| `unrelated` | Two different payments. Their differences mean nothing |

The attempt id covers every term, so a payment with one changed term has another id: that is what
`same_reference` is for. It does not say who is right or why something changed.

## From the command line

```bash
node verify-svm-receipt.mjs decision.json --ledger
node verify-svm-receipt.mjs decision.json --ledger --since 2026-12-23T00:00:00Z
node verify-svm-receipt.mjs decision.json --compare payment.json
```

Exit code: 0 the receipts are valid and the question was answered (either way), 1 a receipt is not
valid, 2 bad input, 3 `unknown`. Read the `LEDGER` line, or `ledger.status` with `--json`.
