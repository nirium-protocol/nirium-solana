// The words of /solana/docs. The code blocks are not here: they are the files in
// solana/sdk/examples/docs, read at build time, so the page shows what was run.
// In a text, `x` is code and [x](url) is a link.
export const EXAMPLES = ["wallets", "seller", "pay", "refuse", "direct", "post-quantum", "pay-post-quantum"] as const;
export type Example = (typeof EXAMPLES)[number];

export type Block =
  | { p: string } | { h: string } | { list: string[] } | { note: string }
  | { cmd: string } | { file: Example } | { js: string } | { table: { head: string[]; rows: string[][] } };
export type Section = { id: string; title: string; blocks: Block[] };
export type Docs = { badge: string; titlePre: string; titleEm: string; lead: string; toc: string; copy: string; copied: string; source: string; sections: Section[] };

const REPO = "https://github.com/nirium-protocol/nirium-solana";
const RECEIPT = "https://raw.githubusercontent.com/nirium-protocol/nirium-solana/main/evidence/2026-11-26/solana-devnet-binding.json";

// Commands and short snippets that read the same in both languages.
const CMD = {
  check: `curl -o receipt.json ${RECEIPT}\nnpx -p nirium-solana nirium-verify-svm receipt.json`,
  install: "mkdir my-app\ncd my-app\nnpm init -y\nnpm install nirium-solana express @solana/kit@8.6.0",
  seller: "node seller.mjs <seller address>",
  pay: "node pay.mjs",
  verify: "npx -p nirium-solana nirium-verify-svm receipt.json",
  mainnet: `import { createX402Fetch, x402Serve, MAINNET } from "nirium-solana";

const pay = createX402Fetch({ signer, network: MAINNET, allowMainnet: true, maxAmountPerPayment: "10000", rpcUrl });
app.use(x402Serve({ payTo, network: MAINNET, rpcUrl, routes: { "GET /data": "$0.01" } }));`,
  verifyJs: `import { verifyReceipt } from "nirium-solana/receipt";

const { ok, checks } = await verifyReceipt(receipt);
for (const c of checks) console.log(c.ok, c.name, c.detail);`,
};

const en: Docs = {
  badge: "Nirium on Solana · Docs",
  titlePre: "Your first receipt on",
  titleEm: "Solana",
  lead: "Charge for an API, pay for one, stop a payment before it is signed, and keep a receipt anyone can check. Every example on this page is a file you can copy, and we ran each one on devnet with the published package.",
  toc: "On this page", copy: "Copy", copied: "Copied", source: "View on GitHub",
  sections: [
    { id: "check", title: "Check a receipt first", blocks: [
      { p: "No wallet needed. This downloads a receipt from one of our own test payments and checks it against Solana devnet. You need Node 20 or newer. In Windows PowerShell, write `curl.exe` instead of `curl`." },
      { cmd: CMD.check },
      { p: "The last line says `RESULT: VALID`. Open the file, change the amount and run it again: it says `INVALID`. You can do the same in the browser with the [receipt checker](/explorer)." },
    ] },
    { id: "quickstart", title: "Quickstart: pay and keep a receipt", blocks: [
      { p: "You will run a small API that charges one cent and a client that pays it. Devnet only, with test tokens." },
      { h: "1. Install" },
      { cmd: CMD.install },
      { h: "2. Make two test wallets" },
      { p: "Save this file in the folder and run `node wallets.mjs`. It prints two addresses. The keys stay in that folder: do not commit them and do not use them for real money." },
      { file: "wallets" },
      { p: "Get test USDC for both addresses at [faucet.circle.com](https://faucet.circle.com), choosing Solana Devnet. The seller needs some too, because a wallet cannot receive USDC until it has a USDC account. Nobody needs SOL here: the facilitator pays the network fee." },
      { h: "3. Start the API" },
      { file: "seller" },
      { cmd: CMD.seller },
      { h: "4. Pay it" },
      { p: "In another terminal, in the same folder:" },
      { file: "pay" },
      { cmd: CMD.pay },
      { p: "It prints the answer, the transaction and `VALID`, and leaves `receipt.json` in the folder. It takes up to a minute, because the receipt waits until Solana finalizes the payment." },
    ] },
    { id: "charge", title: "Charge for your API", blocks: [
      { p: "`x402Serve` is the middleware in `seller.mjs`. It answers `402 Payment Required` with your price, and lets the request through once it is paid." },
      { list: [
        "It runs on your server. The buyer pays your wallet directly; Nirium is not in the middle and receives nothing.",
        "[PayAI](https://payai.network), an independent facilitator, checks and settles each payment. Use another one with `facilitatorUrl`.",
        "If the client sends an `X-Nirium-Ref` header, that reference is written in the payment as its Memo. It is public forever: use an order number, never personal data.",
        "If your wallet has no USDC account yet, paid routes answer `503` and say why. Your other routes keep working.",
      ] },
    ] },
    { id: "refuse", title: "Stop a payment before it is signed", blocks: [
      { p: "A policy looks at the payment the client is about to sign, not at what the seller says it is. If the answer is no, nothing is signed and nothing reaches Solana. With the API still running:" },
      { file: "refuse" },
      { p: "Solana shows nothing about a refused payment, so this signed decision is its only record. You can [try it in the browser](/try) without a wallet." },
      { p: "`createRulesPolicy` is a small set of rules to start with. You can write your own: any object with an `evaluate` function works." },
      { table: { head: ["Option", "What it does", "Code on the receipt"], rows: [
        ["`maxAmount`", "Refuses anything above it", "`AMOUNT_OVER_LIMIT`"],
        ["`approvalAbove`", "Holds the payment: a person has to approve it", "`NEEDS_APPROVAL`"],
        ["`allowPayTo`", "Only these destinations", "`PAYTO_NOT_ALLOWED`"],
        ["`allowAssets`", "Only these tokens", "`ASSET_NOT_ALLOWED`"],
        ["`allowFeePayers`", "Only these facilitators", "`FEE_PAYER_NOT_ALLOWED`"],
        ["`payToProof`", "Refuses if the seller publishes its addresses and this is not one of them (draft)", "`PAYTO_MISMATCH`"],
      ] } },
      { note: "The policy protects you from a wrong or overpriced payment. It does not protect you from code that already has your key." },
    ] },
    { id: "receipt", title: "What a receipt says", blocks: [
      { p: "The chain already has who paid whom, how much and when. The receipt adds what the chain does not keep: what the payment was for and which key declared it. It is a JSON file you store wherever you want." },
      { table: { head: ["Part", "What it holds"], rows: [
        ["`record.payment`", "The exact transfer: transaction, position, token, amount, from and to"],
        ["`record.purpose`", "Your order reference and an optional note"],
        ["`record.response`", "Optional: the hash of what you received"],
        ["`record.seller`", "Optional: the hash of the seller’s own receipt, if it sent one"],
        ["`content_sha256`", "The hash of the whole record. Change one letter and it no longer matches"],
        ["`agent`", "The signature, made with the same key that made the payment"],
      ] } },
      { h: "Payments made without x402" },
      { p: "Any USDC transfer from a wallet can have a receipt too. Give it the transaction:" },
      { file: "direct" },
      { note: "A receipt is tamper-evident: edits show. It proves which key signed, not who that person is, and it does not prove that goods or a service were delivered." },
    ] },
    { id: "verify", title: "Check a receipt", blocks: [
      { p: "Three ways, all with the same open-source code. None of them asks Nirium." },
      { list: ["**In the browser:** open the [receipt checker](/explorer) and paste the JSON.", "**In the terminal:** it exits with 0 if valid, 1 if a check failed and 2 if the file is not a receipt."] },
      { cmd: CMD.verify },
      { list: ["**In your code:** you get every check, not only yes or no."] },
      { js: CMD.verifyJs },
    ] },
    { id: "post-quantum", title: "Post-quantum signature (devnet)", blocks: [
      { p: "A receipt can carry a second signature, ML-DSA-44 (NIST FIPS 204), made to resist quantum computers. It protects the receipt. The payment itself is still signed the usual way." },
      { p: "First the payer registers that key on Solana, once. It needs about 0.03 devnet SOL from [faucet.solana.com](https://faucet.solana.com)." },
      { file: "post-quantum" },
      { p: "From then on, receipts can carry both signatures. The checker only accepts the key if it was registered before the payment:" },
      { file: "pay-post-quantum" },
      { note: "Devnet only. The registry is Know Your Quantum, a program by the Solana Foundation whose repository is archived. Mainnet has no registry yet." },
      { h: "One key for everything (experiment)" },
      { p: `On Edgenet, Solana’s post-quantum test cluster, we made a payment and its receipt with a single ML-DSA-44 key, with no registry. It is a plain transfer, not x402, and it is not in the npm package. [Read the experiment](${REPO}/tree/main/solana/experiments/edgenet).` },
    ] },
    { id: "status", title: "What works today", blocks: [
      { table: { head: ["", "Devnet", "Mainnet"], rows: [
        ["Pay and charge with x402", "Yes", "Yes, one test purchase by our team"],
        ["Receipts and the checker", "Yes", "Yes, on our own test payments"],
        ["Policy before signing", "Yes", "Yes, the same test purchase"],
        ["Post-quantum signature", "Yes", "Not yet"],
      ] } },
      { p: `Every payment in our [evidence folder](${REPO}/tree/main/evidence) is a test by the team, not customer usage. There has been no external audit.` },
      { h: "Using mainnet" },
      { p: "It moves real money, so you have to ask for it. Use your own RPC: the public one limits requests." },
      { js: CMD.mainnet },
      { h: "Limits" },
      { list: ["USDC only.", "One payer key: multisig wallets are not supported.", "Your keys never leave your computer. Nirium never holds your funds."] },
    ] },
    { id: "more", title: "Reference and help", blocks: [
      { list: [
        `[Every function and option](${REPO}/blob/main/solana/README.md)`,
        `[Receipt format](${REPO}/blob/main/docs/payment-binding-v1.md) and [refusal format](${REPO}/blob/main/docs/decision-receipt-v1.md)`,
        `[Report a security problem privately](${REPO}/blob/main/SECURITY.md)`,
        `[Ask a question or report a bug](${REPO}/issues)`,
      ] },
    ] },
  ],
};

const es: Docs = {
  badge: "Nirium en Solana · Docs",
  titlePre: "Tu primer recibo en",
  titleEm: "Solana",
  lead: "Cobra por una API, paga una, detén un pago antes de firmarlo y quédate con un recibo que cualquiera puede revisar. Cada ejemplo de esta página es un archivo que puedes copiar, y todos los corrimos en devnet con el paquete publicado.",
  toc: "En esta página", copy: "Copiar", copied: "Copiado", source: "Ver en GitHub",
  sections: [
    { id: "check", title: "Primero, revisa un recibo", blocks: [
      { p: "No necesitas wallet. Esto descarga el recibo de uno de nuestros pagos de prueba y lo revisa contra Solana devnet. Necesitas Node 20 o más nuevo. En PowerShell de Windows escribe `curl.exe` en lugar de `curl`." },
      { cmd: CMD.check },
      { p: "La última línea dice `RESULT: VALID`. Abre el archivo, cambia el monto y córrelo otra vez: dice `INVALID`. También puedes hacerlo en el navegador con el [revisor de recibos](/explorer)." },
    ] },
    { id: "quickstart", title: "Inicio rápido: paga y guarda el recibo", blocks: [
      { p: "Vas a correr una API pequeña que cobra un centavo y un cliente que la paga. Solo en devnet, con tokens de prueba." },
      { h: "1. Instala" },
      { cmd: CMD.install },
      { h: "2. Crea dos wallets de prueba" },
      { p: "Guarda este archivo en la carpeta y corre `node wallets.mjs`. Imprime dos direcciones. Las llaves se quedan en esa carpeta: no las subas a GitHub ni las uses con dinero real." },
      { file: "wallets" },
      { p: "Pide USDC de prueba para las dos direcciones en [faucet.circle.com](https://faucet.circle.com), eligiendo Solana Devnet. Quien vende también necesita un poco, porque una wallet no puede recibir USDC hasta que tiene una cuenta de USDC. Aquí nadie necesita SOL: el facilitador paga la comisión de la red." },
      { h: "3. Enciende la API" },
      { file: "seller" },
      { cmd: CMD.seller },
      { h: "4. Págala" },
      { p: "En otra terminal, en la misma carpeta:" },
      { file: "pay" },
      { cmd: CMD.pay },
      { p: "Imprime la respuesta, la transacción y `VALID`, y deja `receipt.json` en la carpeta. Tarda hasta un minuto, porque el recibo espera a que Solana dé el pago por definitivo." },
    ] },
    { id: "charge", title: "Cobra por tu API", blocks: [
      { p: "`x402Serve` es la pieza que usa `seller.mjs`. Responde `402 Payment Required` con tu precio y deja pasar la petición cuando ya está pagada." },
      { list: [
        "Corre en tu servidor. Quien compra le paga directo a tu wallet; Nirium no está en medio y no recibe nada.",
        "[PayAI](https://payai.network), un facilitador independiente, revisa y liquida cada pago. Puedes usar otro con `facilitatorUrl`.",
        "Si el cliente manda el encabezado `X-Nirium-Ref`, esa referencia queda escrita en el pago como Memo. Es pública para siempre: usa un número de pedido, nunca datos personales.",
        "Si tu wallet todavía no tiene cuenta de USDC, las rutas de pago responden `503` y dicen por qué. Las demás siguen funcionando.",
      ] },
    ] },
    { id: "refuse", title: "Detén un pago antes de firmarlo", blocks: [
      { p: "Una política revisa el pago que el cliente está por firmar, no lo que el vendedor dice que es. Si la respuesta es no, no se firma nada y nada llega a Solana. Con la API todavía encendida:" },
      { file: "refuse" },
      { p: "Solana no muestra nada de un pago rechazado, así que esta decisión firmada es su único registro. Puedes [probarlo en el navegador](/try) sin wallet." },
      { p: "`createRulesPolicy` es un grupo pequeño de reglas para empezar. Puedes escribir las tuyas: sirve cualquier objeto con una función `evaluate`." },
      { table: { head: ["Opción", "Qué hace", "Código en el recibo"], rows: [
        ["`maxAmount`", "Rechaza todo lo que pase de ahí", "`AMOUNT_OVER_LIMIT`"],
        ["`approvalAbove`", "Deja el pago en espera: una persona lo tiene que aprobar", "`NEEDS_APPROVAL`"],
        ["`allowPayTo`", "Solo estos destinos", "`PAYTO_NOT_ALLOWED`"],
        ["`allowAssets`", "Solo estos tokens", "`ASSET_NOT_ALLOWED`"],
        ["`allowFeePayers`", "Solo estos facilitadores", "`FEE_PAYER_NOT_ALLOWED`"],
        ["`payToProof`", "Rechaza si el vendedor publica sus direcciones y esta no es una de ellas (borrador)", "`PAYTO_MISMATCH`"],
      ] } },
      { note: "La política te protege de un pago equivocado o demasiado caro. No te protege de un código que ya tiene tu llave." },
    ] },
    { id: "receipt", title: "Qué dice un recibo", blocks: [
      { p: "La red ya guarda quién le pagó a quién, cuánto y cuándo. El recibo agrega lo que la red no guarda: para qué fue el pago y qué llave lo declaró. Es un archivo JSON que guardas donde quieras." },
      { table: { head: ["Parte", "Qué guarda"], rows: [
        ["`record.payment`", "La transferencia exacta: transacción, posición, token, monto, de quién y para quién"],
        ["`record.purpose`", "Tu referencia de pedido y una nota opcional"],
        ["`record.response`", "Opcional: el hash de lo que recibiste"],
        ["`record.seller`", "Opcional: el hash del recibo del vendedor, si mandó uno"],
        ["`content_sha256`", "El hash de todo el registro. Si cambias una letra, ya no coincide"],
        ["`agent`", "La firma, hecha con la misma llave que hizo el pago"],
      ] } },
      { h: "Pagos hechos sin x402" },
      { p: "Cualquier transferencia de USDC desde una wallet también puede tener su recibo. Dale la transacción:" },
      { file: "direct" },
      { note: "En un recibo las ediciones se notan. Prueba qué llave firmó, no quién es esa persona, y no prueba que se entregó un producto o un servicio." },
    ] },
    { id: "verify", title: "Revisa un recibo", blocks: [
      { p: "Hay tres formas, todas con el mismo código abierto. Ninguna le pregunta a Nirium." },
      { list: ["**En el navegador:** abre el [revisor de recibos](/explorer) y pega el JSON.", "**En la terminal:** sale con 0 si es válido, 1 si algo falló y 2 si el archivo no es un recibo."] },
      { cmd: CMD.verify },
      { list: ["**En tu código:** recibes cada revisión, no solo un sí o un no."] },
      { js: CMD.verifyJs },
    ] },
    { id: "post-quantum", title: "Firma post-cuántica (devnet)", blocks: [
      { p: "Un recibo puede llevar una segunda firma, ML-DSA-44 (NIST FIPS 204), hecha para resistir a las computadoras cuánticas. Protege el recibo. El pago se sigue firmando como siempre." },
      { p: "Primero, quien paga registra esa llave en Solana, una sola vez. Necesita cerca de 0.03 SOL de devnet, de [faucet.solana.com](https://faucet.solana.com)." },
      { file: "post-quantum" },
      { p: "Desde ahí, los recibos pueden llevar las dos firmas. El revisor solo acepta la llave si se registró antes del pago:" },
      { file: "pay-post-quantum" },
      { note: "Solo en devnet. El registro es Know Your Quantum, un programa de la Solana Foundation cuyo repositorio está archivado. En mainnet todavía no hay registro." },
      { h: "Una sola llave para todo (experimento)" },
      { p: `En Edgenet, la red de pruebas post-cuánticas de Solana, hicimos un pago y su recibo con una sola llave ML-DSA-44, sin registro. Es una transferencia simple, no x402, y no está en el paquete de npm. [Lee el experimento](${REPO}/tree/main/solana/experiments/edgenet).` },
    ] },
    { id: "status", title: "Qué funciona hoy", blocks: [
      { table: { head: ["", "Devnet", "Mainnet"], rows: [
        ["Pagar y cobrar con x402", "Sí", "Sí, una compra de prueba del equipo"],
        ["Recibos y su revisor", "Sí", "Sí, con nuestros propios pagos de prueba"],
        ["Política antes de firmar", "Sí", "Sí, en la misma compra de prueba"],
        ["Firma post-cuántica", "Sí", "Todavía no"],
      ] } },
      { p: `Todos los pagos de nuestra [carpeta de evidencia](${REPO}/tree/main/evidence) son pruebas del equipo, no uso de clientes. No ha habido auditoría externa.` },
      { h: "Usar mainnet" },
      { p: "Mueve dinero real, así que tienes que pedirlo a propósito. Usa tu propio RPC: el público limita las peticiones." },
      { js: CMD.mainnet },
      { h: "Límites" },
      { list: ["Solo USDC.", "Una sola llave paga: no funciona con wallets multifirma.", "Tus llaves nunca salen de tu computadora. Nirium nunca guarda tus fondos."] },
    ] },
    { id: "more", title: "Referencia y ayuda", blocks: [
      { list: [
        `[Todas las funciones y opciones](${REPO}/blob/main/solana/README.md) (en inglés)`,
        `[Formato del recibo](${REPO}/blob/main/docs/payment-binding-v1.md) y [formato del rechazo](${REPO}/blob/main/docs/decision-receipt-v1.md) (en inglés)`,
        `[Reporta un problema de seguridad en privado](${REPO}/blob/main/SECURITY.md)`,
        `[Haz una pregunta o reporta un error](${REPO}/issues)`,
      ] },
    ] },
  ],
};

export const DOCS = { en, es };
export const EXAMPLES_URL = `${REPO}/blob/main/solana/sdk/examples/docs`;
