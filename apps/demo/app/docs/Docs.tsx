"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePrefs } from "../Prefs";
import { DOCS, EXAMPLES_URL, type Block, type Docs, type Example } from "@/lib/docs.ts";

/** `code`, **bold** and [label](href), nothing else. */
export function rich(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/).map((s, i) => {
    if (s.startsWith("`")) return <code key={i}>{s.slice(1, -1)}</code>;
    if (s.startsWith("**")) return <strong key={i}>{s.slice(2, -2)}</strong>;
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(s);
    if (!link) return s;
    return link[2].startsWith("/") ? <Link key={i} href={link[2]}>{link[1]}</Link> : <a key={i} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>;
  });
}

export function Code({ text, name, t }: { text: string; name?: Example; t: Docs }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const id = setTimeout(() => setCopied(false), 1600); return () => clearTimeout(id); }, [copied]);
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied(true), () => {});
  return (
    <div className="doc-code">
      <div className="doc-code-bar">
        {name ? <a href={`${EXAMPLES_URL}/${name}.mjs`} target="_blank" rel="noreferrer" title={t.source}>{name}.mjs ↗</a> : <span />}
        <button type="button" onClick={copy} aria-live="polite">{copied ? t.copied : t.copy}</button>
      </div>
      <pre tabIndex={0}><code>{text}</code></pre>
    </div>
  );
}

export function DocsPage({ code }: { code: Record<Example, string> }) {
  const { lang } = usePrefs();
  const t = DOCS[lang];
  const block = (b: Block, i: number) => {
    if ("p" in b) return <p key={i}>{rich(b.p)}</p>;
    if ("h" in b) return <h3 key={i}>{b.h}</h3>;
    if ("note" in b) return <p key={i} className="doc-note">{rich(b.note)}</p>;
    if ("list" in b) return <ul key={i}>{b.list.map((x) => <li key={x}>{rich(x)}</li>)}</ul>;
    if ("cmd" in b) return <Code key={i} text={b.cmd} t={t} />;
    if ("js" in b) return <Code key={i} text={b.js} t={t} />;
    if ("file" in b) return <Code key={i} text={code[b.file]} name={b.file} t={t} />;
    return (
      <div key={i} className="doc-table" tabIndex={0}>
        <table>
          <thead><tr>{b.table.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>{b.table.rows.map((r) => <tr key={r[0]}>{r.map((c, n) => <td key={n}>{rich(c)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  };
  return (
    <main className="wrap wide">
      <section className="hero doc-hero">
        <p className="badge">{t.badge}</p>
        <h1 className="display">{t.titlePre} <em>{t.titleEm}</em></h1>
        <p className="lead">{t.lead}</p>
      </section>
      <div className="doc">
        <nav className="doc-toc" aria-label={t.toc}>
          <p className="label">{t.toc}</p>
          <ul>{t.sections.map((s) => <li key={s.id}><a href={`#${s.id}`}>{s.title}</a></li>)}</ul>
        </nav>
        <article className="doc-body">
          {t.sections.map((s) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-t`}>
              <h2 id={`${s.id}-t`}>{s.title}</h2>
              {s.blocks.map(block)}
            </section>
          ))}
        </article>
      </div>
    </main>
  );
}
