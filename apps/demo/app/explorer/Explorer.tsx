"use client";
// Receipt explorer: one field, like nirium.xyz/verify. It takes a CID (or a gateway URL), a
// transaction signature, or a receipt pasted or dropped as JSON, says what it detected, and checks
// it in the browser. A CID is fetched from public gateways directly by the browser and its bytes are
// hashed back to the CID before anything is shown. The layout follows the structure of Prova's
// Forensic Explorer (Prova-Solana/Prova, Apache-2.0): one input that detects what was pasted, then a
// detail view. No code or text was copied from it.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePrefs } from "../Prefs";
import { Paper } from "../Paper";
import { PAGE_TEXT } from "@/lib/page-text.ts";
import { GROUPS, STORIES, type Group, type Story } from "@/lib/examples.ts";
import { fromFragment } from "@/lib/sign.ts";
import heroReceipt from "../../../../evidence/2026-11-27/solana-devnet-market-fly-binding.json" with { type: "json" };
import { fetchCid, type Attempt } from "@/lib/ipfs.ts";
import { classify, classifyJson, verifyReceipt, type Input, checkOffline, isChainCheck, reasonKey, FOREIGN_URL, type Verdict } from "@/lib/receipt.ts";
import { DEVNET, MAINNET, MAINNET_BROWSER_RPC, NETWORKS, cleanRpcUrl, explorerTxUrl, asText, formatToken, formatUnits, lookupTransaction, rpcFailureOf, type RpcFailure, type TxView } from "@/lib/chain.ts";
import type { Check } from "nirium-solana/verify";
import { verifyDecision } from "nirium-solana/decision";
import { links, edit, cachingFetch, withFetch, type Edit } from "@/lib/mechanism.ts";
import { Mechanism } from "./Mechanism";
import { After } from "./After";

type Source = { cid: string; gateway: string; cidCheck: boolean | null };
type Result =
  | { kind: "receipt"; network: string; verdict: Verdict; source: Source | null; original: Record<string, any>; doc: Record<string, any>; tx: TxView | null; edits: Edit[]; rpc: string | null }
  | { kind: "decision"; network: string; ok: boolean; checks: Check[]; source: Source | null; doc: Record<string, any>; rpc?: string | null }
  | { kind: "partial"; checks: Check[]; source: Source | null; why: "too-old" | "node-down" }
  | { kind: "tx"; found: TxView[]; publicMainnet: boolean; error: RpcFailure | null }
  | { kind: "foreign"; family: "stellar" | "evm"; cid: string | null }
  | { kind: "mismatch"; cid: string; gateway: string }
  | { kind: "not-found"; cid: string; attempts: Attempt[] }
  | { kind: "unreadable"; message: string }
  | { kind: "invalid"; reason: Extract<Input, { kind: "invalid" }>["reason"] | "bad-link" };

const short = (s: string) => (s.length > 20 ? `${s.slice(0, 8)}…${s.slice(-8)}` : s);
const host = (url: string) => url.replace(/^https:\/\//, "");

export function Explorer() {
  const { lang, t } = usePrefs();
  const [text, setText] = useState("");
  const [rpcText, setRpcText] = useState("");
  const [rpcOpen, setRpcOpen] = useState(false);
  const [busy, setBusy] = useState<null | "fetching" | "checking">(null);
  const [result, setResult] = useState<Result | null>(null);
  const [dragging, setDragging] = useState(false);
  const resultRef = useRef<HTMLElement>(null);
  const fetchRef = useRef<typeof fetch | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const rpcUrl = rpcText.trim() ? cleanRpcUrl(rpcText) : null;
  const rpcBad = rpcText.trim() !== "" && !rpcUrl;
  const detected = text.trim() ? classify(text) : null;
  const v = PAGE_TEXT[lang].verify;
  const inputRef = useRef<HTMLInputElement>(null);
  const [group, setGroup] = useState<Group | null>(null);
  const [allShown, setAllShown] = useState(false); // small screens start with six examples

  async function checkDoc(c: Input, source: Source | null, firstEdit?: Edit) {
    if (c.kind === "foreign") return setResult({ kind: "foreign", family: c.family, cid: source?.cid ?? null });
    if (c.kind === "decision") {
      setBusy("checking");
      const v = await verifyDecision(c.doc);
      return setResult({ kind: "decision", network: c.network, ok: v.ok, checks: v.checks.map((k) => ({ ...k, detail: k.detail ?? "" })), source, doc: c.doc, rpc: rpcUrl });
    }
    if (c.kind !== "receipt") return setResult({ kind: "invalid", reason: c.kind === "invalid" ? c.reason : "not-a-receipt" });
    setBusy("checking");
    // A custom RPC is only for the network it serves; devnet receipts use the public devnet RPC.
    // Without one, mainnet asks a public node that forgets payments after about a day: a payment it
    // does not have, or an error, is reported as not checked, never as invalid.
    let rpc = c.network === MAINNET ? rpcUrl : null;
    if (c.network === MAINNET && !rpc) {
      let why: "too-old" | "node-down" = "too-old";
      const known = await lookupTransaction(c.doc.record.payment.tx, MAINNET, MAINNET_BROWSER_RPC).catch(() => { why = "node-down"; return null; });
      if (!known) { setRpcOpen(true); return setResult({ kind: "partial", checks: checkOffline(c.doc), source, why }); }
      rpc = MAINNET_BROWSER_RPC;
    }
    // One caching fetch per receipt: the edits below re-run the verifier on the answers read here.
    const f = cachingFetch();
    fetchRef.current = f;
    const [verdict, tx] = await withFetch(f, () => Promise.all([
      verifyReceipt(c.doc, c.network, rpc),
      lookupTransaction(c.doc.record.payment.tx, c.network, rpc ?? NETWORKS[c.network].rpc).catch(() => null),
    ]));
    const base = { kind: "receipt" as const, network: c.network, verdict, source, original: c.doc, doc: c.doc, tx, edits: [] as Edit[], rpc };
    setResult(base);
    if (firstEdit) await applyEdits(base, [firstEdit]);
  }

  async function applyEdits(r: Extract<Result, { kind: "receipt" }>, edits: Edit[]) {
    setRechecking(true);
    try {
      const doc = edits.reduce((d, e) => edit(d, e), r.original);
      const verdict = await withFetch(fetchRef.current ?? fetch, () => verifyReceipt(doc, r.network, r.rpc));
      setResult({ ...r, doc, verdict, edits });
    } finally {
      setRechecking(false);
    }
  }

  function onEdit(e: Edit | null) {
    if (result?.kind !== "receipt") return;
    const edits = e === null ? [] : result.edits.includes(e) ? result.edits.filter((x) => x !== e) : [...result.edits, e];
    applyEdits(result, edits);
  }

  async function run(input = text, firstEdit?: Edit) {
    const c = classify(input);
    setResult(null);
    if (c.kind === "invalid") return setResult({ kind: "invalid", reason: c.reason });
    if (c.kind === "foreign") return setResult({ kind: "foreign", family: c.family, cid: null });
    try {
      if (c.kind === "receipt" || c.kind === "decision") return await checkDoc(c, null, firstEdit);
      if (c.kind === "cid") {
        setBusy("fetching");
        const got = await fetchCid(c.cid);
        if (got.status === "mismatch") return setResult({ kind: "mismatch", cid: c.cid, gateway: got.gateway });
        if (got.status === "not-found") return setResult({ kind: "not-found", cid: c.cid, attempts: got.attempts });
        return await checkDoc(classifyJson(new TextDecoder().decode(got.bytes)), { cid: c.cid, gateway: got.gateway, cidCheck: got.cidCheck }, firstEdit);
      }
      setBusy("checking");
      const found: TxView[] = [];
      let error: RpcFailure | null = null;
      const targets: [string, string][] = [[MAINNET, rpcUrl ?? MAINNET_BROWSER_RPC], [DEVNET, NETWORKS[DEVNET].rpc]];
      for (const [network, url] of targets) {
        try { const v = await lookupTransaction(c.signature, network, url); if (v) found.push(v); }
        catch (e) { error = rpcFailureOf(e) ?? "unreachable"; }
      }
      setResult({ kind: "tx", found, publicMainnet: !rpcUrl, error: found.length ? null : error });
    } catch (e) {
      // A file that the checks cannot even read is said so; the page never stays blank.
      setResult({ kind: "unreadable", message: e instanceof Error ? e.message : "" });
    } finally {
      setBusy(null);
    }
  }

  // Shareable, run once on load: /explorer?cid=Qm…, or /explorer#r=… with the whole receipt after
  // the #, which the browser does not send to any server.
  useEffect(() => {
    if (location.hash.startsWith("#r=")) {
      const shared = fromFragment(location.hash);
      let whole = false;
      try { whole = !!shared && typeof JSON.parse(shared) === "object"; } catch { whole = false; }
      if (!shared || !whole) return setResult({ kind: "invalid", reason: "bad-link" });
      setText(shared);
      run(shared);
      return;
    }
    const cid = new URLSearchParams(location.search).get("cid");
    if (cid) { setText(cid); run(cid); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const content = (await file.text()).trim();
    setText(content);
    run(content);
  }

  function open(s: Story) {
    const value = s.cid ?? JSON.stringify(s.doc);
    setText(value);
    run(value, s.edit);
    resultRef.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }

  return (
    <main className="wrap wide checker">
      <section className="hero home">
        <div className="hero-copy">
          <p className="badge">{t.eyebrow}</p>
          <h1 className="display">{t.titlePre} <em>{t.titleEm}</em></h1>
          <p className="lead">{t.intro}</p>
          <div className="ctas">
            <button type="button" className="btn" onClick={() => { inputRef.current?.focus({ preventScroll: true }); inputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }}>{v.heroCheck} <span aria-hidden="true">→</span></button>
            <button type="button" className="btn ghost" disabled={!!busy} onClick={() => open(STORIES[0])}>{v.heroExample}</button>
          </div>
          <Ticks items={v.ticks} />
        </div>
        <HeroPaper />
      </section>

      <form className="card search" onSubmit={(e) => { e.preventDefault(); run(); }}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
        <label className="label" htmlFor="q">{t.inputLabel}</label>
        <div className={`row${dragging ? " over" : ""}`}>
          <input ref={inputRef} id="q" className="field" type="text" autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go"
            value={text} placeholder={t.placeholder} onChange={(e) => setText(e.target.value)} aria-describedby="q-hint" disabled={!!busy} />
          <button className="btn" type="submit" disabled={!!busy || !text.trim()}>{busy ? t.checking : t.check} <span aria-hidden="true">→</span></button>
        </div>
        <p id="q-hint" className="hint detect" aria-live="polite">{detected ? t.detected[detected.kind === "foreign" ? `foreign-${detected.family}` : detected.kind] : t.drop}</p>
        <details className="rpc" open={rpcOpen} onToggle={(e) => setRpcOpen((e.target as HTMLDetailsElement).open)}>
          <summary>{t.rpcLabel}</summary>
          <input id="rpc" className="field" type="url" inputMode="url" autoComplete="off" value={rpcText} onChange={(e) => setRpcText(e.target.value)} aria-label={t.rpcLabel} aria-invalid={rpcBad} aria-describedby="rpc-hint" placeholder="https://" />
          <p id="rpc-hint" className="hint">{rpcBad ? t.rpcBad : v.rpcHint}</p>
        </details>
      </form>

      <section ref={resultRef} className="result checker-result" aria-live="polite" aria-busy={!!busy}>
        {busy && <div className="card working"><span className="spinner" aria-hidden="true" />{busy === "fetching" ? t.fetching : t.checking}</div>}
        {!busy && result && <ResultView result={result} onEdit={onEdit} rechecking={rechecking} />}
      </section>

      <section aria-labelledby="ex-title" className="stories">
        <h2 id="ex-title" className="label">{v.examplesTitle}</h2>
        <p className="section-lead">{v.examplesLead}</p>
        <div className="chips" role="group" aria-label={v.examplesTitle}>
          {[null, ...GROUPS].map((g) => (
            <button key={g ?? "all"} type="button" aria-pressed={group === g} onClick={() => setGroup(g)}>{g ? v.groups[g] : v.all} <span>{g ? STORIES.filter((s) => s.group === g).length : STORIES.length}</span></button>
          ))}
        </div>
        <ul className={group || allShown ? undefined : "few"}>
          {STORIES.filter((s) => !group || s.group === group).map((s) => (
            <li key={s.title.en}>
              <button type="button" className="story" onClick={() => open(s)} disabled={!!busy}>
                <span className={`expect ${s.expected}`}>{v.expected[s.expected]}</span>
                <span className="story-title">{s.title[lang]}</span>
                <span className="story-text">{s.text[lang]}</span>
                <span className="story-meta"><span className="tag">{t.selftest}</span><b>{v.open} →</b></span>
              </button>
            </li>
          ))}
        </ul>
        {!group && !allShown && <button type="button" className="btn ghost more" onClick={() => setAllShown(true)}>{v.showAll}</button>}
      </section>

      <section className="steps" aria-labelledby="steps-title">
        <h2 id="steps-title" className="label">{v.stepsTitle}</h2>
        <Steps items={v.steps} numbered />
      </section>

      <div className="pair">
        <section className="card tile">
          <h2 className="tile-title">{v.signTitle}</h2>
          <p>{v.signText}</p>
          <Link className="btn" href="/sign">{v.signCta} <span aria-hidden="true">→</span></Link>
        </section>
        <section className="card tile">
          <h2 className="tile-title">{v.aloneTitle}</h2>
          <p>{v.aloneText}</p>
          <pre className="cmd"><code>{CLI}</code></pre>
          <Link href="/docs">Docs →</Link>
        </section>
      </div>
    </main>
  );
}

const CLI = "npx -p nirium-solana nirium-verify-svm receipt.json";

export function Ticks({ items }: { items: string[] }) {
  return <ul className="ticks">{items.map((x) => <li key={x}><Mark ok /> {x}</li>)}</ul>;
}

export function Steps({ items, numbered }: { items: [string, string][]; numbered?: boolean }) {
  const List = numbered ? "ol" : "ul";
  return <List className="step-cards">{items.map(([title, text], i) => <li key={title}>{numbered && <span aria-hidden="true">{i + 1}</span>}<h3>{title}</h3><p>{text}</p></li>)}</List>;
}

/** A real receipt the visitor can alter: the stamp is the verifier's answer, computed right here. */
function HeroPaper() {
  const { lang } = usePrefs();
  const v = PAGE_TEXT[lang].verify;
  const [cheat, setCheat] = useState(false);
  const { doc, ok } = useMemo(() => {
    const doc: Record<string, any> = structuredClone(heroReceipt);
    if (cheat) doc.record.payment.amount = "1000000";
    return { doc, ok: checkOffline(doc).every((c) => c.ok) };
  }, [cheat]);
  const p = doc.record.payment;
  return (
    <div className="slip-stage">
      <Paper changed={cheat ? "amount" : undefined} stamp={{ state: ok ? "valid" : "invalid", text: ok ? v.stampOk : v.stampBad }}
        data={{ amount: Number(formatUnits(p.amount, p.decimals)).toFixed(2), to: p.to, from: p.from, forWhat: doc.record.purpose.note, ref: doc.record.purpose.ref, network: "devnet", signed: doc.agent.key }} />
      <button type="button" className="btn small-btn cheat" aria-pressed={cheat} onClick={() => setCheat(!cheat)}>{cheat ? v.restore : v.cheat}</button>
      <p className="slip-note" aria-live="polite">{cheat ? v.paperNoteBad : v.paperNote}</p>
    </div>
  );
}

function SourceLine({ source }: { source: Source | null }) {
  const { t } = usePrefs();
  if (!source) return null;
  const ok = source.cidCheck === true;
  return (
    <p className={`source ${ok ? "pass" : "warn"}`}>
      <Mark ok={ok} /> {ok ? t.cidMatch : t.cidUnchecked} <span className="mono">{short(source.cid)}</span> · {t.servedBy} <span className="mono">{host(source.gateway)}</span>
    </p>
  );
}

function ResultView({ result, onEdit, rechecking }: { result: Result; onEdit: (e: Edit | null) => void; rechecking: boolean }) {
  const { lang, t } = usePrefs();
  const w = PAGE_TEXT[lang].verify;
  if (result.kind === "invalid") return <p className="card note">{result.reason === "bad-link" ? w.badLink : t.invalidInput[result.reason]}</p>;
  if (result.kind === "unreadable") return <p className="card note">{t.badInput} <span className="mono">{result.message}</span></p>;
  if (result.kind === "tx") return <TxResult result={result} />;
  if (result.kind === "foreign") {
    const href = result.family === "stellar" && result.cid ? `${FOREIGN_URL.stellar}?cid=${encodeURIComponent(result.cid)}` : result.family === "evm" && result.cid ? `${FOREIGN_URL.evm}?cid=${encodeURIComponent(result.cid)}` : FOREIGN_URL[result.family];
    return <p className="card note">{t.foreign[result.family]} <a href={href}>{t.foreignLink[result.family]} →</a></p>;
  }
  if (result.kind === "mismatch") return <div className="card note bad"><p className="verdict invalid"><Mark ok={false} /> {t.fail}</p><p>{t.mismatch.replace("{gateway}", host(result.gateway)).replace("{cid}", result.cid)}</p></div>;
  if (result.kind === "not-found") return (
    <div className="card note">
      <p>{t.notFound}</p>
      <ul className="attempts mono">{result.attempts.map((a) => <li key={a.gateway}>{host(a.gateway)}: {a.status}</li>)}</ul>
      <pre className="cmd"><code>curl -sL https://nirium.myfilebase.com/ipfs/{result.cid} -o receipt.json && npx -p nirium-solana nirium-verify-svm receipt.json</code></pre>
    </div>
  );
  if (result.kind === "decision") return <DecisionResult result={result} />;
  // No chain is needed to say no: a receipt that fails on its own is invalid wherever the payment is.
  const failed = result.kind === "partial" && result.checks.some((c) => !c.ok);
  if (result.kind === "partial") return (
    <div>
      <SourceLine source={result.source} />
      <p className={`verdict ${failed ? "invalid" : "incomplete"}`}><Mark ok={failed ? false : null} /> {failed ? t.invalid : t.partial}</p>
      <p>{failed ? t.invalidLead : t.partialLead}</p>
      <CheckGroup title={t.groupReceipt} checks={result.checks} />
      {!failed && <div className="card note"><p>{result.why === "too-old" ? w.tooOld : w.nodeDown}</p><pre className="cmd"><code>{CLI}</code></pre></div>}
    </div>
  );
  const v = result.verdict;
  if (v.status === "needs-rpc") return null;
  if (v.status === "rpc-error") return <p className="card note warn">{t.rpcError[v.failure]}</p>;
  if (v.status === "bad-input") return <p className="card note">{t.badInput} <span className="mono">{v.message}</span></p>;
  // The second, post-quantum signature is optional: its checks only exist when the receipt carries one.
  const pq = v.checks.filter((c) => c.name.startsWith("pq"));
  const label = v.status === "valid" ? t.valid : v.status === "invalid" ? t.invalid : t.incomplete;
  const lead = v.status === "incomplete" ? `${t.incompleteLead} ${t.rpcError[v.failure]}` : v.status === "valid" ? t.validLead : t.invalidLead;
  return (
    <div>
      <SourceLine source={result.source} />
      <p className={`verdict ${v.status}`}><Mark ok={v.status === "incomplete" ? null : v.status === "valid"} /> {label} <span className="net">{NETWORKS[result.network].name}</span>{result.edits.length > 0 && <span className="net edited">{t.mech.edited}</span>}</p>
      <p>{result.edits.length ? t.mech.editedLead : lead}</p>
      {pq.length > 0 && !pq.some((c) => c.unknown) && <p className={`source ${pq.every((c) => c.ok) ? "pass" : "warn"}`}><Mark ok={pq.every((c) => c.ok)} /> {pq.every((c) => c.ok) ? t.pqPass : t.pqFail}</p>}
      <Mechanism links={links(result.doc, result.tx, v.checks)} network={NETWORKS[result.network].name} purpose={asText(result.doc.record?.purpose?.note) || null}
        edits={result.edits} onEdit={onEdit} rechecking={rechecking} />
      <details className="all-checks">
        <summary>{t.mech.allChecks.replace("{n}", String(v.checks.length))}</summary>
        <CheckGroup title={t.groupReceipt} checks={v.checks.filter((c) => !isChainCheck(c.name))} />
        <CheckGroup title={t.groupChain} checks={v.checks.filter((c) => isChainCheck(c.name))} />
      </details>
    </div>
  );
}

function CheckGroup({ title, checks }: { title: string; checks: Check[] }) {
  const { t } = usePrefs();
  if (!checks.length) return null;
  return (
    <section className="group">
      <h3>{title}</h3>
      <ol className="checks">
        {checks.map((c, i) => {
          // Two kinds of "not checked": the chain did not answer, or the file for an optional field was not given.
          const unread = !!c.unknown || c.detail === "present, not checked";
          const why = !c.ok && !unread && reasonKey(c.name);
          return (
            <li key={i} className={unread ? "skip" : c.ok ? "pass" : "fail"}>
              <span className="state"><Mark ok={unread ? null : c.ok} /> {unread ? t.incomplete : c.ok ? t.pass : t.fail}</span>
              <span className="mono name">{c.name}</span>
              {c.unknown && <span className="why">{t.mech.notChecked}</span>}
              {why && <span className="why">{t.reasons[why]}</span>}
              {c.detail && <span className="mono detail">{c.detail}</span>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function TxResult({ result }: { result: Extract<Result, { kind: "tx" }> }) {
  const { lang, t } = usePrefs();
  const w = PAGE_TEXT[lang].verify;
  return (
    <div>
      {result.error && <p className="card note warn">{t.rpcError[result.error]}</p>}
      {!result.found.length && !result.error && <p className="card note">{w.txNotFound}</p>}
      {!result.found.length && result.publicMainnet && <p className="card note">{w.txMainnetNote}</p>}
      {result.found.map((v) => (
        <article key={v.network} className="group">
          <h3>{t.txTitle} <span className="net">{t.txOn} {NETWORKS[v.network].name}</span></h3>
          <p>{t.txLead}</p>
          {v.failed && <p className="note warn">{t.txFailed}</p>}
          {!v.transfers.length && <p className="note">{t.txNone}</p>}
          <dl className="facts mono">
            <dt>{t.txSlot}</dt><dd>{v.slot}</dd>
            <dt>{t.txTime}</dt><dd>{v.blockTime ? new Date(v.blockTime * 1000).toLocaleString(lang) : "n/a"}</dd>
            {v.memos.flatMap((m, i) => [<dt key={`mt${i}`}>{t.txMemo}</dt>, <dd key={`md${i}`}>{m}</dd>])}
          </dl>
          {v.transfers.map((x) => (
            <dl key={x.index} className="facts mono transfer">
              <dt>{t.instruction}</dt><dd>{x.index}</dd>
              <dt>{t.txFrom}</dt><dd title={x.from}>{short(x.from)}</dd>
              <dt>{t.txTo}</dt><dd title={x.to ?? ""}>{x.to ? short(x.to) : t.unknownOwner}</dd>
              <dt>{t.txAmount}</dt><dd>{formatUnits(x.amount, x.decimals)} {x.usdc ? "USDC" : x.mint ? short(x.mint) : ""}</dd>
            </dl>
          ))}
          <a href={explorerTxUrl(v.signature, v.network)} target="_blank" rel="noreferrer">{t.explorerLink}</a>
          {v.transfers.some((x) => x.usdc) && !v.failed && <p><Link href={`/sign?tx=${v.signature}`}>{w.signThis} →</Link></p>}
        </article>
      ))}
    </div>
  );
}

export function Mark({ ok }: { ok: boolean | null }) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14">
      {ok === null ? <path d="M3 7h8" stroke="currentColor" strokeWidth="2" /> : ok ? <path d="M2.5 7.5 5.5 10.5 11.5 3.5" fill="none" stroke="currentColor" strokeWidth="2" /> : <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="2" />}
    </svg>
  );
}

export function DecisionResult({ result }: { result: Extract<Result, { kind: "decision" }> }) {
  const { t } = usePrefs();
  const r = result.doc.record ?? {};
  const i = r.intent ?? {};
  const outcome = asText(r.decision?.outcome);
  // Only the hash is signed here: whatever was decided, by whom and for how much is not in the file.
  const hashOnly = result.ok && !result.doc.record;
  const lead = hashOnly ? t.decision.hashOnly : !result.ok ? t.decision.invalidLead : outcome === "DENY" ? t.decision.deny : outcome === "WAIT" ? t.decision.wait : t.decision.other;
  return (
    <div>
      <SourceLine source={result.source} />
      <p className={`verdict ${hashOnly ? "incomplete" : result.ok ? "valid" : "invalid"}`}><Mark ok={hashOnly ? null : result.ok} /> {hashOnly ? t.partial : result.ok ? t.valid : t.invalid} <span className="net">{NETWORKS[result.network].name}</span>{outcome && <span className="net">{outcome}</span>}</p>
      <p>{lead}</p>
      {!hashOnly && <dl className="facts mono">
        <dt>{t.decision.outcome}</dt><dd>{outcome}</dd>
        {r.decision?.reason && <><dt>{t.decision.reason}</dt><dd>{asText(r.decision.reason)}</dd></>}
        {r.decision?.policyVersion && <><dt>{t.decision.policy}</dt><dd>{asText(r.decision.policyVersion)}</dd></>}
        <dt>{t.decision.amount}</dt><dd>{formatToken(i.amount, i.asset, result.network)}</dd>
        <dt>{t.decision.to}</dt><dd title={asText(i.to)}>{short(asText(i.to))}</dd>
        <dt>{result.ok ? t.decision.from : t.decision.fromUnsigned}</dt><dd title={asText(i.from)}>{short(asText(i.from))}</dd>
        <dt>{t.decision.resource}</dt><dd>{asText(i.resource)}</dd>
        {r.purpose?.note && <><dt>{t.decision.purpose}</dt><dd>{asText(r.purpose.note)}</dd></>}
        {r.purpose?.ref && <><dt>{t.decision.ref}</dt><dd>{asText(r.purpose.ref)}</dd></>}
      </dl>}
      {result.ok && result.doc.record && <After key={result.doc.content_sha256} doc={result.doc} network={result.network} rpc={result.rpc} />}
      <p className="note">{t.decision.noChain}</p>
      <CheckGroup title={t.groupReceipt} checks={result.checks} />
    </div>
  );
}
