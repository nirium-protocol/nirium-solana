"use client";
// Two receipts in, one table out: what the policy was asked to decide next to what was paid, with the
// paid side read from Solana. The comparison is the library's (nirium-solana/ledger), not this file's.
import { useEffect, useRef, useState } from "react";
import { compareReceipts, type Comparison } from "nirium-solana/ledger";
import { usePrefs } from "../Prefs";
import { Mark, Steps, Ticks } from "../explorer/Explorer";
import { AFTER_TEXT } from "@/lib/after-text.ts";
import { headline, paymentState, readSide, rpcFor, type ReadProblem, type Side } from "@/lib/after.ts";
import { asText, explorerTxUrl, formatToken, NETWORKS } from "@/lib/chain.ts";
import { fromFragment } from "@/lib/sign.ts";
import allowed from "../../../../evidence/2026-12-23/solana-devnet-held-allowed.json" with { type: "json" };
import paid from "../../../../evidence/2026-12-23/solana-devnet-held-payment.json" with { type: "json" };
import refused from "../../../../evidence/2026-12-23/solana-devnet-price-deny.json" with { type: "json" };
import cheaper from "../../../../evidence/2026-12-23/solana-devnet-price-payment.json" with { type: "json" };

const EXAMPLES = [[allowed, paid], [refused, cheaper], [refused, paid]] as const;
const SIDES = ["decision", "payment"] as const;
type Shown = { result: Comparison; payment: Record<string, any> };

const short = (s: string) => (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) ? `${s.slice(0, 6)}…${s.slice(-6)}` : s);

export function Compare() {
  const { lang } = usePrefs();
  const w = AFTER_TEXT[lang].compare;
  const [text, setText] = useState<Record<Side, string>>({ decision: "", payment: "" });
  const [problem, setProblem] = useState<Partial<Record<Side, ReadProblem>>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const resultRef = useRef<HTMLElement>(null);

  // /compare#r=… brings a decision from the checker. The part after # never leaves the browser.
  useEffect(() => {
    const doc = fromFragment(location.hash);
    if (doc) setText((t) => ({ ...t, decision: doc }));
  }, []);

  const write = (side: Side, value: string) => {
    setText((t) => ({ ...t, [side]: value }));
    setProblem((p) => ({ ...p, [side]: undefined }));
  };

  async function run(input = text) {
    setBusy(true); setFailed(false); setShown(null); setProblem({});
    try {
      const [d, p] = await Promise.all(SIDES.map((s) => readSide(input[s], s)));
      if ("problem" in d || "problem" in p) return setProblem({ decision: "problem" in d ? d.problem : undefined, payment: "problem" in p ? p.problem : undefined });
      const result = await compareReceipts(d.doc, p.doc, { rpc: rpcFor(p.doc.record.payment.network) });
      setShown({ result, payment: p.doc });
      resultRef.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    } catch { setFailed(true); } finally { setBusy(false); }
  }

  function example(i: number) {
    const next = { decision: JSON.stringify(EXAMPLES[i][0], null, 2), payment: JSON.stringify(EXAMPLES[i][1], null, 2) };
    setText(next);
    run(next);
  }

  async function drop(side: Side, e: React.DragEvent) {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) write(side, (await file.text()).trim());
  }

  return (
    <main className="wrap wide">
      <section className="hero sign-hero">
        <p className="badge">{w.badge}</p>
        <h1 className="display">{w.titlePre} <em>{w.titleEm}</em></h1>
        <p className="lead">{w.lead}</p>
        <Ticks items={w.ticks} />
      </section>

      <section className="examples-row" aria-labelledby="cmp-examples">
        <h2 id="cmp-examples">{w.examples}</h2>
        <div className="chips">{w.exampleNames.map((name, i) => <button key={name} type="button" disabled={busy} onClick={() => example(i)}>{name}</button>)}</div>
        <p className="hint">{w.exampleNote}</p>
      </section>

      <form className="compare-form" onSubmit={(e) => { e.preventDefault(); run(); }}>
        {SIDES.map((side, i) => (
          <div key={side} className="card step" onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(side, e)}>
            <h2><span aria-hidden="true">{i + 1}</span><label htmlFor={side}>{w[side]}</label></h2>
            <textarea id={side} className="field mono" rows={5} spellCheck={false} autoComplete="off" autoCapitalize="off" placeholder={w.placeholder}
              value={text[side]} onChange={(e) => write(side, e.target.value)} aria-invalid={!!problem[side]} aria-describedby={`${side}-hint`} />
            <p id={`${side}-hint`} className={problem[side] ? "oops" : "hint"}>{problem[side] ? w.problems[problem[side]!] : side === "decision" ? w.decisionHint : w.paymentHint}</p>
          </div>
        ))}
        <button type="submit" className="btn" disabled={busy}>{w.go} <span aria-hidden="true">→</span></button>
      </form>

      <section ref={resultRef} className="result checker-result" aria-live="polite" aria-busy={busy}>
        {busy && <div className="card working"><span className="spinner" aria-hidden="true" />{w.working}</div>}
        {failed && <p className="oops">{w.failed}</p>}
        {shown && <Table {...shown} />}
      </section>

      <section className="steps" aria-labelledby="when-title">
        <h2 id="when-title" className="label">{w.whenTitle}</h2>
        <Steps items={w.when} />
      </section>
    </main>
  );
}

function Table({ result: r, payment }: Shown) {
  const { lang } = usePrefs();
  const w = AFTER_TEXT[lang].compare;
  const state = paymentState(payment, r);
  const head = headline(r, state);
  const list = r.differs.map((f) => w.fields[f].toLowerCase()).join(", ");
  const outcome = asText(r.outcome);
  const said = Object.hasOwn(w.said, outcome) ? w.said[outcome] : w.said.other.replace("{outcome}", outcome);
  const coin = r.rows.find((x) => x.field === "asset")!;
  // A receipt that does not check out can carry anything here, so every value is shown as text.
  const show = (field: string, raw: string | null, asset: string | null) => {
    if (raw === null) return w.notStated;
    const value = asText(raw);
    if (field === "amount") return formatToken(value, asset, r.rows[0].authorized);
    if (field === "network") return NETWORKS[value]?.name ?? value;
    if (field === "asset") return value === NETWORKS[r.rows[0].authorized]?.usdc ? "USDC" : short(value);
    return short(value);
  };
  const words = {
    "decision-bad": [w.decisionState.false, ""], "payment-bad": [w.paymentState.invalid, ""],
    changed: [w.changedHead, w.text.same_reference], unread: [w.unreadHead, w.unreadText],
    same_attempt: [w.head.same_attempt, w.text.same_attempt], same_reference: [w.head.same_reference, w.text.same_reference], unrelated: [w.head.unrelated, w.text.unrelated],
  }[head];
  const tone = head === "same_attempt" ? "valid" : head === "unread" || head === "same_reference" || head === "unrelated" ? "incomplete" : "invalid";
  return (
    <div>
      <p className={`verdict ${tone}`}><Mark ok={tone === "valid" ? true : tone === "invalid" ? false : null} /> {words[0]}</p>
      {words[1] && <p>{words[1].replace("{fields}", list)}</p>}
      {r.decision.ok && r.relation !== "unrelated" && <p>{head === "same_attempt" && outcome === "DENY" ? w.noAndPaid : said} {(r.differs.length > 0) && w.noJudge}</p>}
      <ul className="states">
        <li className={r.decision.ok ? "pass" : "fail"}><Mark ok={r.decision.ok} /> {w.decisionState[r.decision.ok ? "true" : "false"]}</li>
        <li className={state === "valid" ? "pass" : state === "invalid" ? "fail" : "warn"}><Mark ok={state === "valid" ? true : state === "invalid" ? false : null} /> {w.paymentState[state]}</li>
      </ul>
      {r.relation !== "unrelated" && (
        <table className="sides">
          <thead><tr><th scope="col"><span className="sr">{lang === "es" ? "Dato" : "Term"}</span></th><th scope="col">{w.columns.authorized}</th><th scope="col">{r.tx.read ? w.columns.paid : w.columns.paidUnread}</th></tr></thead>
          <tbody>
            {r.rows.map((row) => (
              <tr key={row.field} className={row.equal === false ? "diff" : undefined}>
                <th scope="row">{w.fields[row.field]}</th>
                <td data-side={w.columns.authorized} title={asText(row.authorized)}>{show(row.field, row.authorized, coin.authorized)}</td>
                <td data-side={r.tx.read ? w.columns.paid : w.columns.paidUnread} title={asText(row.chain ?? row.receipt)}>
                  {show(row.field, row.chain ?? row.receipt, coin.chain ?? coin.receipt)}
                  {row.equal !== null && <span className={row.equal ? "pass" : "fail"}><Mark ok={row.equal} /> {row.equal ? w.same : w.different}</span>}
                  {row.field === "resource" && row.receipt !== null && r.tx.read && <span className="hint">{w.offChain}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p><a href={explorerTxUrl(r.tx.signature, payment.record.payment.network)} target="_blank" rel="noreferrer">{w.openPayment} ↗</a></p>
    </div>
  );
}
