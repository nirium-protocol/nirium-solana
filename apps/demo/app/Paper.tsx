"use client";
// The receipt drawn as paper, with the fields of a real one. Shared by the checker's hero and by the
// sign page, where it fills in as the visitor goes.
import { PAGE_TEXT } from "@/lib/page-text.ts";
import { usePrefs } from "./Prefs";

export type PaperData = { amount?: string; to?: string | null; from?: string; forWhat?: string; ref?: string; network?: string; signed?: string };
export type Stamp = { state: "valid" | "invalid" | "incomplete" | "draft"; text: string };
const short = (s: string) => (s.length > 14 ? `${s.slice(0, 5)}…${s.slice(-5)}` : s);

export function Paper({ data, stamp, changed }: { data: PaperData; stamp: Stamp; changed?: keyof PaperData }) {
  const { lang } = usePrefs();
  const p = PAGE_TEXT[lang].paper;
  const row = (key: keyof PaperData, label: string, value: string | null | undefined, empty: string, mono = false) => (
    <div className={changed === key ? "changed" : undefined}>
      <dt>{label}</dt>
      <dd className={`${mono ? "mono" : ""}${value ? "" : " empty"}`} title={mono && value ? value : undefined}>{value ? (mono ? short(value) : value) : empty}</dd>
    </div>
  );
  return (
    <div className="slip">
      <div className="slip-paper">
        <p className="slip-head">{p.head}{data.network && <span>{data.network}</span>}</p>
        <p className={`slip-amount${changed === "amount" ? " changed" : ""}${data.amount ? "" : " empty"}`}>{data.amount ?? "0.00"} <span>USDC</span></p>
        <dl>
          {row("to", p.to, data.to, p.unknown, true)}
          {row("from", p.from, data.from, p.unknown, true)}
          {row("forWhat", p.forWhat, data.forWhat, p.blank)}
          {row("ref", p.ref, data.ref, "—")}
          {row("signed", p.signed, data.signed, p.waiting, true)}
        </dl>
        <p key={stamp.text} className={`slip-stamp ${stamp.state}`}>{stamp.text}</p>
      </div>
    </div>
  );
}
