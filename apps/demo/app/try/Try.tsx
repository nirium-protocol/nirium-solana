"use client";
// Set a limit, let an agent try to pay, and read what is left when the payment is refused. The
// payment is built and decided by the published library in this tab (lib/practice.ts); nothing is
// sent to Solana or to Nirium.
import { useRef, useState } from "react";
import Link from "next/link";
import { usePrefs } from "../Prefs";
import { DecisionResult } from "../explorer/Explorer";
import { DEVNET, formatUnits, rpcFailureOf } from "@/lib/chain.ts";
import { PRICES, attempt, check, editedAmount, throwawaySigner, type Practice, type Signer } from "@/lib/practice.ts";
import type { Check } from "nirium-solana/verify";

type Shown = Practice & { ok: boolean; checks: Check[]; edited: boolean; view: Record<string, any> };
type Failure = "network" | "key" | "other";
const usd = (atomic: string) => `$${Number(formatUnits(atomic, 6)).toFixed(2)}`;

export function Try() {
  const { t } = usePrefs();
  const s = t.tryPage;
  const [price, setPrice] = useState<string>("500000");
  const [limit, setLimit] = useState<string>("10000");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const signerRef = useRef<Signer | null>(null);
  const resultRef = useRef<HTMLElement>(null);

  async function view(p: Practice, edited: boolean) {
    const doc = edited ? editedAmount(p.doc) : p.doc;
    const v = await check(doc);
    setShown({ ...p, edited, view: doc, ok: v.ok, checks: v.checks.map((c) => ({ ...c, detail: c.detail ?? "" })) });
  }

  async function run() {
    setBusy(true); setShown(null); setFailure(null);
    try {
      try { signerRef.current ??= await throwawaySigner(); } catch { return setFailure("key"); }
      const note = s.note.replace("{price}", usd(price)).replace("{limit}", usd(limit));
      await view(await attempt({ price, limit, signer: signerRef.current, note }), false);
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
    } catch (e) {
      setFailure(rpcFailureOf(e) ? "network" : "other");
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!shown) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(shown.doc, null, 2) + "\n"], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "nirium-practice-receipt.json" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const pick = (legend: string, value: string, set: (v: string) => void) => (
    <fieldset className="pick" disabled={busy}>
      <legend className="label">{legend}</legend>
      <div>
        {PRICES.map((p) => <button key={p} type="button" className="btn ghost small-btn choice" aria-pressed={value === p} onClick={() => set(p)}>{usd(p)}</button>)}
      </div>
    </fieldset>
  );

  return (
    <main className="wrap">
      <section className="hero">
        <p className="badge">{s.badge}</p>
        <h1 className="display">{s.titlePre} <em>{s.titleEm}</em></h1>
        <p className="lead">{s.lead}</p>
      </section>

      <form className="card search" onSubmit={(e) => { e.preventDefault(); run(); }}>
        <div className="picks">
          {pick(s.limitLabel, limit, setLimit)}
          {pick(s.priceLabel, price, setPrice)}
        </div>
        <button className="btn" type="submit" disabled={busy}>{busy ? s.working : s.go} <span aria-hidden="true">→</span></button>
        <p className="hint">{s.hint}</p>
      </form>

      <section ref={resultRef} className="result try-result" aria-live="polite" aria-busy={busy}>
        {failure && <p className="card note warn">{s.failure[failure]}</p>}
        {shown && (
          <>
            <h2 className="try-head">{shown.edited ? s.editedHead : shown.outcome === "DENY" ? s.denied : s.signed}</h2>
            <p className="try-lead">{shown.edited ? s.editedText : shown.outcome === "DENY" ? s.deniedText : s.signedText}</p>
            <p className="try-actions">
              <button type="button" className="btn ghost small-btn" aria-pressed={shown.edited} onClick={() => view(shown, !shown.edited)}>{shown.edited ? s.restore : s.edit}</button>
              <button type="button" className="btn ghost small-btn" onClick={download}>{s.download}</button>
            </p>
            <DecisionResult result={{ kind: "decision", network: DEVNET, ok: shown.ok, checks: shown.checks, source: null, doc: shown.view }} />
          </>
        )}
      </section>

      <p className="note">{s.code} <Link href="/explorer">{s.explorerLink} →</Link></p>
    </main>
  );
}
