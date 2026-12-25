"use client";
// Under a decision receipt that checks out: did that payment settle anyway? It reads the payer's
// history from the visitor's browser and always says which range it read.
import { useState } from "react";
import Link from "next/link";
import { checkDecisionOnLedger, type LedgerAnswer } from "nirium-solana/ledger";
import { usePrefs } from "../Prefs";
import { AFTER_TEXT } from "@/lib/after-text.ts";
import { rpcFor } from "@/lib/after.ts";
import { explorerTxUrl, formatToken } from "@/lib/chain.ts";
import { toFragment } from "@/lib/sign.ts";

const TONE = { not_observed: "valid", observed: "found", unknown: "incomplete" } as const;

export function After({ doc, network, rpc }: { doc: Record<string, any>; network: string; rpc?: string | null }) {
  const { lang } = usePrefs();
  const w = AFTER_TEXT[lang].after;
  const [answer, setAnswer] = useState<LedgerAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [since, setSince] = useState("");
  const outcome = doc.record.decision.outcome === "DENY" || doc.record.decision.outcome === "WAIT" ? doc.record.decision.outcome as "DENY" | "WAIT" : "other";
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(lang, { dateStyle: "medium", timeStyle: "short" }) : "?");

  async function look() {
    setBusy(true);
    // The date is a day of the visitor's own calendar, from its first minute.
    try { setAnswer(await checkDecisionOnLedger(doc, { rpc: rpcFor(network, rpc), ...(since ? { since: new Date(`${since}T00:00`) } : {}) })); }
    finally { setBusy(false); }
  }

  const a = answer;
  // The part of the node's history that counts starts at the later of the two.
  const from = a && (a.range.fromTime && a.range.fromTime > a.range.neededFrom ? a.range.fromTime : a.range.neededFrom);
  const fields = (list: string[]) => list.map((f) => AFTER_TEXT[lang].compare.fields[f as "amount"].toLowerCase()).join(", ");
  return (
    <section className="after" aria-labelledby="after-title">
      <h3 id="after-title">{w.title}</h3>
      {!a && <p>{w.lead[outcome]}</p>}
      <div aria-live="polite" aria-busy={busy}>
        {busy && <p className="working-line"><span className="spinner" aria-hidden="true" />{w.looking}</p>}
        {!busy && a && (
          <>
            <p className={`after-answer ${TONE[a.status]}`}>{w.head[a.status]}</p>
            <p>{a.status === "unknown" ? w.unknown[a.reason!].replace("{from}", when(a.range.fromTime)) : w[a.status]}{a.status === "observed" && ` ${w.observedNote[outcome]}`}</p>
            {a.payment && <p><a href={explorerTxUrl(a.payment.tx, network)} target="_blank" rel="noreferrer">{w.seeTx} ↗</a> <span className="hint">{when(a.payment.time)}</span></p>}
            {a.range.toTime && a.read.accounts.length > 0 && a.reason !== "rpc_error" && (
              <p className="hint">{w.range.replace("{from}", when(from)).replace("{to}", when(a.range.toTime)).replace("{n}", String(a.read.signatures))} {a.status === "not_observed" && (a.range.neededBecause === "since" ? w.becauseSince : w.becauseFormat)}</p>
            )}
            {a.failed.length > 0 && <p className="hint">{w.failed.replace("{n}", String(a.failed.length))}</p>}
            {a.related.length > 0 && (
              <details className="similar">
                <summary>{w.related} ({a.related.length})</summary>
                <ul>{a.related.map((r) => (
                  <li key={r.tx}>
                    <a href={explorerTxUrl(r.tx, network)} target="_blank" rel="noreferrer">{formatToken(r.amount, r.asset, network)} · {when(r.time)} ↗</a>
                    <span className="mono">{r.memo ?? "—"}</span>
                    <span className="hint">{w.relatedDiffers.replace("{fields}", fields(r.differs))}</span>
                  </li>
                ))}</ul>
              </details>
            )}
            <details className="similar">
              <summary>{w.limitsHead}</summary>
              <ul className="plain">{w.limits.map((x) => <li key={x}>{x}</li>)}</ul>
            </details>
          </>
        )}
      </div>
      {!busy && a?.reason === "range_not_covered" && (
        <p className="since"><label htmlFor="since">{w.since}</label><input id="since" className="field" type="date" min="2026-11-27" value={since} onChange={(e) => setSince(e.target.value)} /></p>
      )}
      {!busy && (
        <div className="try-actions">
          {(!a || a.status === "unknown") && <button type="button" className="btn" onClick={look}>{a ? w.again : w.look} <span aria-hidden="true">→</span></button>}
          <Link className={a && a.status !== "unknown" ? "btn" : "btn ghost"} href={`/compare#${toFragment(doc)}`}>{w.toCompare}</Link>
        </div>
      )}
    </section>
  );
}
