"use client";
import Link from "next/link";
import pkg from "nirium-solana/package.json";
import { usePrefs } from "./Prefs";
import { HeroArt, Ribbon } from "./Fx";

const REPO = "https://github.com/nirium-protocol/nirium-solana";
const MARKET = "https://nirium-market-solana.fly.dev/v1/market/info";

// The entry page: what Nirium on Solana is, and what already exists, each with an honest state.
export default function Home() {
  const { lang, t } = usePrefs();
  const h = t.homePage;
  return (
    <main className="wrap wide">
      <section className="hero home">
        <div className="hero-copy">
        <p className="badge">{h.badge}</p>
        <h1 className="display">{h.titlePre} <em>Solana</em></h1>
        <p className="lead">{h.lead}</p>
        <div className="mainnet">
          <p className="mainnet-head"><span className="mainnet-dot" aria-hidden="true" />{h.onMainnet}</p>
          <ul className="mainnet-items">{h.mainnetItems.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
        <div className="ctas">
          <Link className="btn" href="/explorer">{h.verifyCta} <span aria-hidden="true">→</span></Link>
          <Link className="btn ghost" href="/try">{h.payTitle}</Link>
        </div>
        </div>
        <HeroArt chain="Solana" receipt={lang === "es" ? "RECIBO" : "RECEIPT"} />
      </section>

      <Ribbon words={[h.badge, t.status.checksValue, `${t.status.stored}: ${t.status.storedValue}`, "Solana"]} />

      <h2 className="label">{h.existsTitle}</h2>
      <ul className="tiles">
        <li className="card tile">
          <p className="state-pill live">{h.practice}</p>
          <h3 className="tile-title">{h.payTitle}</h3>
          <p>{h.payText}</p>
          <Link href="/try">{h.payLink} →</Link>
        </li>
        <li className="card tile">
          <p className="state-pill live">{h.live}</p>
          <h3 className="tile-title">{h.verifyTitle}</h3>
          <p>{h.verifyText}</p>
          <Link href="/explorer">{h.verifyLink} →</Link>
        </li>
        <li className="card tile">
          <p className="state-pill live">{h.signPill}</p>
          <h3 className="tile-title">{h.signTitle}</h3>
          <p>{h.signText}</p>
          <Link href="/sign">{h.signLink} →</Link>
        </li>
        <li className="card tile">
          <p className="state-pill live">{h.live}</p>
          <h3 className="tile-title">{h.compareTitle}</h3>
          <p>{h.compareText}</p>
          <Link href="/compare">{h.compareLink} →</Link>
        </li>
        <li className="card tile">
          <p className="state-pill live">{h.charging}</p>
          <h3 className="tile-title">{h.marketTitle}</h3>
          <p>{h.marketText}</p>
          <p className="mono small">{h.marketSales}</p>
          <a href={MARKET} target="_blank" rel="noreferrer" className="mono small">/v1/market/info ↗</a>
        </li>
        <li className="card tile">
          <p className="state-pill live">npm · {pkg.version}</p>
          <h3 className="tile-title">{h.libraryTitle}</h3>
          <p>{h.libraryText}</p>
          <pre className="cmd"><code>npm install nirium-solana</code></pre>
          <Link href="/developers">{h.buildLink} →</Link>
          <Link href="/docs">{h.docsCta} →</Link>
          <a href="https://www.npmjs.com/package/nirium-solana" target="_blank" rel="noreferrer">npmjs.com ↗</a>
          <a href={REPO} target="_blank" rel="noreferrer">{h.repoCta} ↗</a>
        </li>
      </ul>
    </main>
  );
}
