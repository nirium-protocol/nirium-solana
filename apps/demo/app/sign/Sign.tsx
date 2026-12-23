"use client";
// A receipt for a payment the visitor already made: paste the transaction, write what it was for,
// sign with the wallet that paid. The wallet signs one line of text, never a transaction, and the
// receipt never leaves this browser unless the visitor shares it (lib/sign.ts).
import { useEffect, useRef, useState } from "react";
import { usePrefs } from "../Prefs";
import { Paper, type PaperData, type Stamp } from "../Paper";
import { Mark, Steps, Ticks } from "../explorer/Explorer";
import { PAGE_TEXT } from "@/lib/page-text.ts";
import { cleanRpcUrl, extractSignature, formatUnits, NETWORKS, rpcFailureOf, type TxView } from "@/lib/chain.ts";
import { NOTE_MAX, REF_MAX, defaultRef, findPayment, nodeFor, signReceipt, signable, strangerReceipt, toFragment, type Signed } from "@/lib/sign.ts";
import { WalletError, connect, signerOf, watchWallets, type Wallet } from "@/lib/wallets.ts";
import sample from "../../../../evidence/2026-12-09/solana-devnet-direct-memo-binding.json" with { type: "json" };

type Busy = null | "finding" | "wallet" | "settling";
const SAMPLE_TX = sample.record.payment.tx;
const short = (s: string) => `${s.slice(0, 5)}…${s.slice(-5)}`;

export function Sign() {
  const { lang, t } = usePrefs();
  const s = PAGE_TEXT[lang].sign;
  const [txText, setTxText] = useState("");
  const [rpcText, setRpcText] = useState("");
  const [rpcOpen, setRpcOpen] = useState(false);
  const [view, setView] = useState<TxView | null>(null);
  const [index, setIndex] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [ref, setRef] = useState("");
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [busy, setBusy] = useState<Busy>(null);
  const [problem, setProblem] = useState<{ step: 1 | 3; text: string } | null>(null);
  const [done, setDone] = useState<(Signed & { stranger: boolean }) | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const step2 = useRef<HTMLElement>(null);
  const resultRef = useRef<HTMLElement>(null);
  const rpcUrl = rpcText.trim() ? cleanRpcUrl(rpcText) : null;
  const rpcBad = rpcText.trim() !== "" && !rpcUrl;

  useEffect(() => watchWallets(setWallets), []);
  // The checker links here with the transaction already written.
  useEffect(() => {
    const tx = new URLSearchParams(location.search).get("tx");
    if (tx) { setTxText(tx); find(tx); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const options = view ? signable(view).options : [];
  const transfer = options.find((x) => x.index === index) ?? null;
  const isSample = view?.signature === SAMPLE_TX;
  const goTo = (el: HTMLElement | null) => requestAnimationFrame(() => el?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));

  function reset() { setView(null); setIndex(null); setProblem(null); setDone(null); }

  async function find(input = txText) {
    reset();
    const signature = extractSignature(input);
    if (!signature) return setProblem({ step: 1, text: s.notASignature });
    setBusy("finding");
    try {
      const { view: found, failure } = await findPayment(signature, rpcUrl);
      if (!found) {
        if (!failure) setRpcOpen(true);
        return setProblem({ step: 1, text: failure ? t.rpcError[failure] : s.notFound });
      }
      const { options, problem } = signable(found);
      if (problem) return setProblem({ step: 1, text: s.problems[problem] });
      setView(found);
      setIndex(options.length === 1 ? options[0].index : null);
      goTo(step2.current);
    } finally { setBusy(null); }
  }

  async function make(wallet: Wallet | null) {
    if (!view || !transfer) return;
    setProblem(null); setDone(null);
    const words = { view, transfer, ref, note, rpcUrl: nodeFor(view.network, rpcUrl) };
    try {
      let out: Signed;
      if (wallet) {
        setBusy("wallet");
        const accounts = await connect(wallet);
        const account = accounts.find((a) => a.address === transfer.from);
        if (!account) return setProblem({ step: 3, text: s.otherAccount.replace("{connected}", short(accounts[0].address)).replace("{payer}", short(transfer.from)) });
        const signer = signerOf(wallet, account);
        setBusy("settling");
        out = await signReceipt(words, { ...signer, signMessages: async (m) => { setBusy("wallet"); try { return await signer.signMessages(m); } finally { setBusy("settling"); } } });
      } else {
        setBusy("settling");
        out = await strangerReceipt(words);
      }
      setDone({ ...out, stranger: !wallet });
      goTo(resultRef.current);
    } catch (e) {
      const m = String((e as Error)?.message ?? e);
      const failure = rpcFailureOf(e);
      setProblem({ step: 3, text: e instanceof WalletError ? s.walletErrors[e.kind] : /top-level Memo/.test(m) ? s.memos : /not finalized/.test(m) ? s.slow : failure ? t.rpcError[failure] : s.other });
    } finally { setBusy(null); }
  }

  async function copy(text: string, key: string) {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(null), 2000); } catch { window.prompt("", text); }
  }

  function download(doc: Record<string, any>) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2) + "\n"], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: "nirium-receipt.json" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const amount = transfer ? formatUnits(transfer.amount, transfer.decimals) : undefined;
  const signedPayment = done?.doc.record;
  const paper: PaperData = {
    amount, to: transfer?.to, from: transfer?.from, network: view ? NETWORKS[view.network].name : undefined,
    forWhat: signedPayment ? signedPayment.purpose.note ?? "—" : note.trim() || undefined,
    ref: signedPayment?.purpose.ref ?? (ref.trim() || (view ? defaultRef(view) : undefined)),
    signed: done?.doc.agent?.key,
  };
  const status = done?.verdict.status;
  const verdict = status === "valid" ? "valid" : status === "invalid" ? "invalid" : "pending";
  const stamp: Stamp = !done ? { state: "draft", text: s.stamps.draft } : { state: verdict === "pending" ? "incomplete" : verdict, text: s.stamps[verdict] };
  const checkerUrl = done ? `/solana/explorer#${toFragment(done.doc)}` : "";

  return (
    <main className="wrap wide signer">
      <section className="hero sign-hero">
        <p className="badge">{s.badge}</p>
        <h1 className="display">{s.titlePre} <em>{s.titleEm}</em></h1>
        <p className="lead">{s.lead}</p>
        <Ticks items={s.ticks} />
      </section>

      <div className="desk">
        <div className="desk-steps">
          <form className="card step" onSubmit={(e) => { e.preventDefault(); find(); }}>
            <h2><span aria-hidden="true">1</span>{s.step1}</h2>
            <label className="field-label" htmlFor="tx">{s.txLabel}</label>
            <div className="row">
              <input id="tx" className="field" type="text" autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="search" value={txText} placeholder={s.txPlaceholder}
                onChange={(e) => { setTxText(e.target.value); if (view || done) reset(); }} aria-describedby="tx-hint" disabled={!!busy} />
              <button className="btn" type="submit" disabled={!!busy || !txText.trim()}>{busy === "finding" ? s.finding : s.find}</button>
            </div>
            <p id="tx-hint" className="hint">{s.where}</p>
            {problem?.step === 1 && <p className="oops" role="alert">{problem.text}</p>}
            {!view && <button type="button" className="textlink" disabled={!!busy} onClick={() => { setTxText(SAMPLE_TX); find(SAMPLE_TX); }}>{s.sample} →</button>}
            <details className="rpc" open={rpcOpen} onToggle={(e) => setRpcOpen((e.target as HTMLDetailsElement).open)}>
              <summary>{t.rpcLabel}</summary>
              <input className="field" type="url" inputMode="url" autoComplete="off" value={rpcText} onChange={(e) => setRpcText(e.target.value)} aria-label={t.rpcLabel} aria-invalid={rpcBad} aria-describedby="rpc-hint" placeholder="https://" />
              <p id="rpc-hint" className="hint">{rpcBad ? t.rpcBad : PAGE_TEXT[lang].verify.rpcHint}</p>
            </details>
          </form>

          <section ref={step2} className={`card step${view ? "" : " off"}`} aria-disabled={!view}>
            <h2><span aria-hidden="true">2</span>{s.step2}</h2>
            {view && transfer && <p className="found"><Mark ok /> {s.foundTitle}: <b>{amount} USDC</b> → <span className="mono">{short(transfer.to ?? "")}</span> · {NETWORKS[view.network].name}</p>}
            {view && options.length > 1 && (
              <fieldset className="which"><legend>{s.pick}</legend>
                {options.map((x) => <label key={x.index}><input type="radio" name="which" checked={index === x.index} onChange={() => { setIndex(x.index); setDone(null); }} /> <b>{formatUnits(x.amount, x.decimals)} USDC</b> <span className="mono">{short(x.from)} → {short(x.to ?? "")}</span></label>)}
              </fieldset>
            )}
            {isSample && <p className="hint sample">{s.sampleNote}</p>}
            <fieldset className="words" disabled={!view || !!busy}>
              <label className="field-label" htmlFor="note">{s.noteLabel}</label>
              <input id="note" className="field" type="text" maxLength={NOTE_MAX} value={note} placeholder={s.notePlaceholder} onChange={(e) => { setNote(e.target.value); setDone(null); }} aria-describedby="note-hint" />
              <label className="field-label" htmlFor="ref">{s.refLabel}</label>
              <input id="ref" className="field" type="text" maxLength={REF_MAX} value={ref} placeholder={view ? defaultRef(view) : ""} onChange={(e) => { setRef(e.target.value); setDone(null); }} />
              <p id="note-hint" className="hint">{s.privacy}</p>
            </fieldset>
          </section>

          <section className={`card step${transfer ? "" : " off"}`} aria-disabled={!transfer}>
            <h2><span aria-hidden="true">3</span>{s.step3}</h2>
            {wallets.length > 0 ? (
              <div className="wallets" role="group" aria-label={s.wallets}>
                {wallets.map((w) => (
                  <button key={w.name} type="button" className="btn" disabled={!transfer || !!busy} onClick={() => make(w)}>
                    {/^data:image\//.test(w.icon ?? "") && <img src={w.icon} alt="" width="22" height="22" />}{s.signWith.replace("{wallet}", w.name)}
                  </button>
                ))}
              </div>
            ) : (
              <p className="hint nowallet">{s.noWallet} <button type="button" className="textlink" onClick={() => copy(`${location.origin}/solana/sign${view ? `?tx=${view.signature}` : ""}`, "page")}>{copied === "page" ? s.copied : s.copyPage}</button></p>
            )}
            <p className="hint">{s.safe}</p>
            {(busy === "wallet" || busy === "settling") && <p className="working-line" role="status"><span className="spinner" aria-hidden="true" />{busy === "wallet" ? s.signing : s.settling}</p>}
            {problem?.step === 3 && <p className="oops" role="alert">{problem.text}</p>}
            <div className="stranger">
              <h3>{s.stranger}</h3>
              <p className="hint">{s.strangerText}</p>
              <button type="button" className="btn ghost small-btn" disabled={!transfer || !!busy} onClick={() => make(null)}>{s.strangerGo}</button>
            </div>
          </section>
        </div>

        <aside ref={resultRef} className="desk-paper" aria-live="polite">
          <div className="slip-stage"><Paper data={paper} stamp={stamp} /></div>
          {done && (
            <div className="done">
              <h2>{done.stranger ? s.strangerHead : verdict === "valid" ? s.doneTitle : s.stamps[verdict]}</h2>
              <p>{done.stranger && verdict === "invalid" ? s.strangerDone : verdict === "valid" ? s.doneText : verdict === "invalid" ? s.notValid : s.notChecked}</p>
              <div className="try-actions">
                {!done.stranger && verdict === "valid" && <button type="button" className="btn small-btn" onClick={() => copy(location.origin + checkerUrl, "link")}>{copied === "link" ? s.copied : s.copyLink}</button>}
                {!done.stranger && <button type="button" className="btn ghost small-btn" onClick={() => download(done.doc)}>{s.download}</button>}
                <a className="btn ghost small-btn" href={checkerUrl} target="_blank" rel="noreferrer">{s.openChecker}</a>
                {!done.stranger && <button type="button" className="textlink" onClick={() => { reset(); setTxText(""); setNote(""); setRef(""); scrollTo({ top: 0 }); }}>{s.again}</button>}
              </div>
              {!done.stranger && verdict === "valid" && <p className="hint">{s.linkNote}</p>}
            </div>
          )}
        </aside>
      </div>

      <section className="steps">
        <h2 className="label">{s.whenTitle}</h2>
        <Steps items={s.when} />
      </section>

      <section className="limits">
        <h2 className="label">{s.limitsTitle}</h2>
        <div className="pair">
          <div className="card yes"><h3>{s.showsHead}</h3><ul>{s.shows.map((x) => <li key={x}><Mark ok /> <span>{x}</span></li>)}</ul></div>
          <div className="card no"><h3>{s.showsNotHead}</h3><ul>{s.showsNot.map((x) => <li key={x}><Mark ok={false} /> <span>{x}</span></li>)}</ul></div>
        </div>
      </section>
    </main>
  );
}
