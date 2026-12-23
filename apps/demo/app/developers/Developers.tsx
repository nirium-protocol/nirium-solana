"use client";
import { useState } from "react";
import Link from "next/link";
import pkg from "nirium-solana/package.json";
import { usePrefs } from "../Prefs";
import { Paper } from "../Paper";
import { Code, rich } from "../docs/Docs";
import { Mark, Ticks } from "../explorer/Explorer";
import { DOCS, type Example } from "@/lib/docs.ts";
import sample from "../../../../evidence/2026-12-23/solana-devnet-held-payment.json" with { type: "json" };
import { DEV_TEXT, INSTALL_CMD, SKILL_CMD } from "@/lib/dev-text.ts";

const p = sample.record.payment;
const REPO = "https://github.com/nirium-protocol/nirium-solana";

export function Developers({ code }: { code: Record<Example, string> }) {
  const { lang } = usePrefs();
  const w = DEV_TEXT[lang];
  const docs = DOCS[lang];
  const [job, setJob] = useState(0);
  const j = w.jobs[job];
  return (
    <main className="wrap wide dev">
      <section className="hero dev-hero">
        <div>
          <p className="badge">{w.badge}</p>
          <h1 className="display">{w.titlePre} <em>{w.titleEm}</em></h1>
          <p className="lead">{w.lead}</p>
          <Code text={INSTALL_CMD} t={docs} />
          <div className="ctas">
            <Link className="btn" href="/docs#quickstart">{w.start} <span aria-hidden="true">→</span></Link>
            <a className="btn ghost" href="https://www.npmjs.com/package/nirium-solana" target="_blank" rel="noreferrer">{w.npm} · {pkg.version}</a>
          </div>
          <Ticks items={w.ticks} />
        </div>
        <div className="slip-stage">
          <Paper stamp={{ state: "valid", text: w.stamp }} data={{ amount: "0.01", to: p.to, from: p.from, forWhat: w.paperFor, ref: "order-42", network: "devnet", signed: p.from }} />
          <p className="slip-note">{w.paperNote}</p>
        </div>
      </section>

      <section aria-labelledby="jobs-title">
        <h2 id="jobs-title" className="label">{w.jobsTitle}</h2>
        <p className="section-lead">{w.jobsLead}</p>
        <div className="chips" role="group" aria-label={w.jobsTitle}>
          {w.jobs.map((x, i) => <button key={x.file} type="button" aria-pressed={i === job} onClick={() => setJob(i)}>{x.tab}</button>)}
        </div>
        <div className="job">
          <div><h3>{j.title}</h3><p>{j.text}</p><Link className="more-link" href="/docs#quickstart">{w.jobsMore} →</Link></div>
          <Code key={j.file} text={code[j.file]} name={j.file} t={docs} />
        </div>
      </section>

      <section className="ai" aria-labelledby="ai-title">
        <h2 id="ai-title" className="label">{w.aiTitle}</h2>
        <p className="section-lead">{w.aiLead}</p>
        <Code text={SKILL_CMD} t={docs} />
        <ul className="says">{w.prompts.map((p) => <li key={p}><b>{w.say}</b><p>{p}</p></li>)}</ul>
        <p className="hint">{w.aiNote}</p>
      </section>

      <section aria-labelledby="tools-title">
        <h2 id="tools-title" className="label">{w.afterTitle}</h2>
        <p className="section-lead">{w.afterLead}</p>
        <ul className="tiles three">{w.tools.map((x) => (
          <li key={x.title} className="card tile"><h3 className="tile-title">{x.title}</h3><p>{x.text}</p><Link href={x.href} aria-label={x.title}>{lang === "es" ? "Abrir" : "Open"} →</Link></li>
        ))}</ul>
        <p className="doc-note">{rich(w.afterNote)}</p>
      </section>

      <div className="pair">
        <section className="card tile">
          <h2 className="tile-title">{w.ownTitle}</h2>
          <p>{w.ownText}</p>
          <ul className="links">{w.own.map((x) => <li key={x}>{rich(x)}</li>)}</ul>
        </section>
        <section className="card tile">
          <h2 className="tile-title">{w.honestTitle}</h2>
          <ul className="honest">{w.honest.map((x) => <li key={x}><Mark ok={null} /> <span>{x}</span></li>)}</ul>
        </section>
      </div>

      <div className="ctas dev-end">
        <Link className="btn" href="/docs">{w.docs} <span aria-hidden="true">→</span></Link>
        <a className="btn ghost" href={REPO} target="_blank" rel="noreferrer">{w.source} ↗</a>
        <a className="btn ghost" href={`${REPO}/issues`} target="_blank" rel="noreferrer">{w.ask} ↗</a>
      </div>
    </main>
  );
}
