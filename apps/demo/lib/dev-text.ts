// The words of /solana/developers. The code is not here: it is the files in solana/sdk/examples/docs,
// the same ones the docs show, read at build time. `x` is code and [x](url) is a link.
import type { Example } from "./docs.ts";

const REPO = "https://github.com/nirium-protocol/nirium-solana";
export const SKILL_CMD = "npx skills add nirium-protocol/nirium-solana --skill nirium-solana";
export const INSTALL_CMD = "npm install nirium-solana express @solana/kit@8.6.0";

type Job = { file: Example; tab: string; title: string; text: string };

const en = {
  badge: "For people who build",
  titlePre: "Every payment your app makes,", titleEm: "explained",
  lead: "One library for USDC on Solana. Charge for your API, let an agent pay with a limit, say no before anything is signed, and keep a receipt anyone can check. Your keys stay with you.",
  ticks: ["Free and open source (Apache-2.0)", "Start on devnet with test money", "Nirium never touches the payment"],
  stamp: "Example", paperFor: "Weekly report", paperNote: "What your program is left with after paying: a small file, signed with its own key.",
  start: "Start here", npm: "See it on npm",
  jobsTitle: "What do you need today?",
  jobsLead: "Each one is a whole file, not a fragment. We ran them on devnet with the published package.",
  jobs: [
    { file: "seller", tab: "Charge", title: "Charge for your API", text: "One line puts a price on a route. Whoever calls it pays your wallet directly, with the open x402 standard. No accounts to manage and no card fees." },
    { file: "pay", tab: "Pay", title: "Pay, with a ceiling", text: "Your program pays by itself up to the amount you set. Anything above it is refused before signing. At the end you hold a receipt of what it was for." },
    { file: "refuse", tab: "Say no", title: "Say no, and keep the proof", text: "Your rules look at the payment that is about to be signed. If the answer is no, nothing moves, and the signed refusal is the only record that it was ever tried." },
    { file: "direct", tab: "Explain one you made", title: "Give a receipt to a payment you already made", text: "It works for a plain USDC transfer too, with no x402. Hand it the transaction and write the reason." },
  ] as Job[],
  jobsMore: "How to set up the test wallets, step by step",
  aiTitle: "Building with an AI assistant?",
  aiLead: "Give it our skill, a short guide it reads by itself. Then ask in your own words.",
  aiNote: "Works with Claude Code, Cursor and other assistants that support skills. The guide tells it to start on devnet, to always set a limit and never to print a key.",
  say: "You say",
  prompts: [
    "Charge one cent for each call to /report in my Express API, on Solana devnet.",
    "Let my agent buy data, never above half a cent, and keep a receipt of what it refused.",
    "Check this receipt and tell me what it was for.",
  ],
  afterTitle: "And when someone asks, show them",
  afterLead: "The same checks your code can run, in pages you can send to anyone.",
  tools: [
    { href: "/explorer", title: "Check a receipt", text: "Paste it and watch every check run against Solana." },
    { href: "/explorer?cid=QmT4qw5QpF2ffB2o1BQcpbGQDG8gRuu7bzDJqFhPU1VUkb", title: "Was a refused payment made anyway?", text: "Open a refusal and look for it on Solana. Three possible answers: it does not appear, it was paid, or we cannot know." },
    { href: "/compare", title: "Decided and paid, side by side", text: "Two receipts in, one table out, with the term that changed marked." },
  ],
  afterNote: `The last two are also functions, \`checkDecisionOnLedger\` and \`compareReceipts\`. They are [in the repository](${REPO}/blob/main/docs/ledger-check-v1.md) and not on npm yet.`,
  ownTitle: "Do you write in another language?",
  ownText: "A receipt is a JSON file with an open format. You can check one without our code.",
  own: [
    `[Payment receipt format](${REPO}/blob/main/docs/payment-binding-v1.md)`,
    `[Decision receipt format](${REPO}/blob/main/docs/decision-receipt-v1.md)`,
    `[Test vectors](${REPO}/tree/main/vectors): inputs with the answer your checker should give`,
  ],
  honestTitle: "Before you build on it",
  honest: [
    "It works on devnet and mainnet. So far every payment is a test by our own team.",
    "There has been no external audit.",
    "Only USDC, and only wallets with one key.",
    "A receipt proves which key signed. It does not prove who that person is, or that anything was delivered.",
  ],
  docs: "Read the docs", source: "Look at the code", ask: "Ask us something",
};
export type DevText = typeof en;

const es: DevText = {
  badge: "Para quien construye",
  titlePre: "Cada pago que hace tu app,", titleEm: "explicado",
  lead: "Una librería para USDC en Solana. Cobra por tu API, deja que un agente pague con límite, di que no antes de que se firme nada y guarda un recibo que cualquiera puede revisar. Tus llaves se quedan contigo.",
  ticks: ["Gratis y de código abierto (Apache-2.0)", "Empiezas en devnet, con dinero de prueba", "Nirium nunca toca el pago"],
  stamp: "Ejemplo", paperFor: "Reporte semanal", paperNote: "Lo que le queda a tu programa después de pagar: un archivo pequeño, firmado con su propia llave.",
  start: "Empieza aquí", npm: "Verla en npm",
  jobsTitle: "¿Qué necesitas hoy?",
  jobsLead: "Cada uno es un archivo completo, no un pedazo. Los corrimos en devnet con el paquete publicado.",
  jobs: [
    { file: "seller", tab: "Cobrar", title: "Cobra por tu API", text: "Una línea le pone precio a una ruta. Quien la llama le paga directo a tu cartera, con el estándar abierto x402. Sin cuentas que administrar y sin comisiones de tarjeta." },
    { file: "pay", tab: "Pagar", title: "Paga, con un tope", text: "Tu programa paga solo hasta el monto que tú pongas. Lo que pase de ahí se rechaza antes de firmar. Al final te quedas con un recibo de para qué fue." },
    { file: "refuse", tab: "Decir que no", title: "Di que no y guarda la prueba", text: "Tus reglas miran el pago que está por firmarse. Si la respuesta es no, no se mueve nada, y el rechazo firmado es el único registro de que alguien lo intentó." },
    { file: "direct", tab: "Explicar uno que ya hiciste", title: "Dale su recibo a un pago que ya hiciste", text: "También sirve con una transferencia normal de USDC, sin x402. Le das la transacción y escribes el motivo." },
  ],
  jobsMore: "Cómo preparar las carteras de prueba, paso a paso",
  aiTitle: "¿Construyes con un asistente de IA?",
  aiLead: "Dale nuestra skill, una guía corta que lee solo. Después pídeselo con tus palabras.",
  aiNote: "Funciona con Claude Code, Cursor y otros asistentes que admiten skills. La guía le dice que empiece en devnet, que siempre ponga un límite y que nunca imprima una llave.",
  say: "Tú dices",
  prompts: [
    "Cobra un centavo por cada llamada a /report en mi API de Express, en Solana devnet.",
    "Deja que mi agente compre datos, nunca por más de medio centavo, y guarda recibo de lo que rechazó.",
    "Revisa este recibo y dime para qué fue.",
  ],
  afterTitle: "Y cuando alguien pregunte, enséñaselo",
  afterLead: "Las mismas revisiones que corre tu código, en páginas que le puedes mandar a cualquiera.",
  tools: [
    { href: "/explorer", title: "Revisa un recibo", text: "Pégalo y mira cada revisión correr contra Solana." },
    { href: "/explorer?cid=QmT4qw5QpF2ffB2o1BQcpbGQDG8gRuu7bzDJqFhPU1VUkb", title: "¿Un pago rechazado se hizo de todos modos?", text: "Abre un rechazo y búscalo en Solana. Hay tres respuestas posibles: no aparece, sí se pagó, o no se puede saber." },
    { href: "/compare", title: "Lo decidido y lo pagado, lado a lado", text: "Entran dos recibos y sale una tabla, con el dato que cambió marcado." },
  ],
  afterNote: `Las dos últimas también son funciones, \`checkDecisionOnLedger\` y \`compareReceipts\`. Están [en el repositorio](${REPO}/blob/main/docs/ledger-check-v1.md) y todavía no en npm.`,
  ownTitle: "¿Programas en otro lenguaje?",
  ownText: "Un recibo es un archivo JSON con formato abierto. Puedes revisar uno sin usar nuestro código.",
  own: [
    `[Formato del recibo de pago](${REPO}/blob/main/docs/payment-binding-v1.md)`,
    `[Formato del recibo de decisión](${REPO}/blob/main/docs/decision-receipt-v1.md)`,
    `[Vectores de prueba](${REPO}/tree/main/vectors): entradas con la respuesta que debe dar tu revisor`,
  ],
  honestTitle: "Antes de construir con esto",
  honest: [
    "Funciona en devnet y en mainnet. Hasta hoy, todos los pagos son pruebas de nuestro equipo.",
    "No ha habido auditoría externa.",
    "Solo USDC, y solo carteras de una llave.",
    "Un recibo prueba qué llave firmó. No prueba quién es esa persona ni que se entregó algo.",
  ],
  docs: "Lee la documentación", source: "Mira el código", ask: "Pregúntanos algo",
};

export const DEV_TEXT = { en, es };
