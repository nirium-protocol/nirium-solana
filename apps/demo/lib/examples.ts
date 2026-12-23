// Examples as stories: receipts of the team's own test payments, labeled that way on the page. The
// ones with a CID are fetched from public gateways and their CID is recomputed, like anything a
// visitor pastes; the others are the files in evidence/, opened as pasted JSON.
// The first one runs every check on its own, without the visitor's RPC.
import directMemo from "../../../evidence/2026-12-09/solana-devnet-direct-memo-binding.json" with { type: "json" };
import directNoMemo from "../../../evidence/2026-12-09/solana-devnet-direct-nomemo-binding.json" with { type: "json" };
import heldWait from "../../../evidence/2026-12-23/solana-devnet-held-wait.json" with { type: "json" };
import priceDeny from "../../../evidence/2026-12-23/solana-devnet-price-deny.json" with { type: "json" };
import pqTampered from "../../../evidence/2026-12-16/solana-devnet-pq-tampered-signature.json" with { type: "json" };
import pqOtherKey from "../../../evidence/2026-12-16/solana-devnet-pq-other-key.json" with { type: "json" };
import pqLate from "../../../evidence/2026-12-16/solana-devnet-pq-registered-after.json" with { type: "json" };
import type { Edit } from "./mechanism.ts";

type Words = { en: string; es: string };
export const GROUPS = ["payments", "stopped", "caught", "quantum", "other"] as const;
export type Group = (typeof GROUPS)[number];
/** What the page should answer: every check passes, at least one fails, or it is not a full verdict here. */
export type Expected = "valid" | "invalid" | "partial" | "foreign";
export type Story = { group: Group; expected: Expected; title: Words; text: Words; edit?: Edit } & ({ cid: string; doc?: undefined } | { cid?: undefined; doc: Record<string, any> });

const SALE = "QmWMvQ8pcAGs2fojuZvUzxj68VvZfdYYpbR8gqL6j9cCi6";

export const STORIES: readonly Story[] = [
  {
    group: "payments", expected: "valid", cid: SALE,
    title: { en: "A payment on devnet, checked end to end", es: "Un pago en devnet, comprobado de punta a punta" },
    text: {
      en: "One cent of test money. Every check runs in front of you, including the ones against the chain.",
      es: "Un centavo de prueba. Todas las revisiones corren frente a ti, también las que se hacen contra la cadena.",
    },
  },
  {
    group: "payments", expected: "valid", doc: directMemo,
    title: { en: "A plain transfer, with an order number", es: "Una transferencia normal, con número de orden" },
    text: {
      en: "No shop and no API: money sent from one wallet to another. The order number is on the chain too, so both sides must match.",
      es: "Sin tienda ni API: dinero enviado de una cartera a otra. El número de orden también quedó en la cadena, así que los dos lados deben coincidir.",
    },
  },
  {
    group: "payments", expected: "valid", doc: directNoMemo,
    title: { en: "A transfer that says nothing on chain", es: "Una transferencia que no dice nada en la cadena" },
    text: {
      en: "The chain shows an amount and two addresses. The reason lives only in this receipt, signed by the wallet that paid.",
      es: "La cadena muestra un monto y dos direcciones. El motivo vive solo en este recibo, firmado por la cartera que pagó.",
    },
  },
  {
    group: "payments", expected: "valid", cid: "QmXmmVHWqGHDCgp6WLQCienWqkA16CyKf5dKP84EhTtFLA",
    title: { en: "A sale of the x402 market", es: "Una venta del market x402" },
    text: {
      en: "A program paid $0.01 for one answer about the Solana network, on devnet. The payer signed this receipt for that exact transfer.",
      es: "Un programa pagó $0.01 por una respuesta sobre la red de Solana, en devnet. Quien pagó firmó este recibo para esa transferencia exacta.",
    },
  },
  {
    group: "payments", expected: "partial", cid: "Qme4Cwz5suiYQ5bRKjQqvxFdtRWwDQSbE5m2ZxLNq8Vuhg",
    title: { en: "The first payment on Solana mainnet", es: "El primer pago en Solana mainnet" },
    text: {
      en: "0.01 USDC on 27 Nov 2026 (UTC). It is too old for the free public node, so the page checks the signature, says what is missing and does not call it valid.",
      es: "0.01 USDC el 27 nov 2026 (UTC). Ya es viejo para el nodo público gratuito, así que la página revisa la firma, dice qué falta y no lo llama válido.",
    },
  },
  {
    group: "stopped", expected: "valid", cid: "QmT4qw5QpF2ffB2o1BQcpbGQDG8gRuu7bzDJqFhPU1VUkb",
    title: { en: "A payment that never happened", es: "Un pago que nunca ocurrió" },
    text: {
      en: "The payer’s limit was $0.005 and the price was $0.01, so it was refused before signing. The chain knows nothing about it. This receipt does.",
      es: "El límite era de $0.005 y el precio de $0.01, así que se rechazó antes de firmar. La cadena no sabe nada de esto. Este recibo sí.",
    },
  },
  {
    group: "stopped", expected: "valid", cid: "QmWccVYqxr7SUrZiaF5RQur6og8eBirKnGYrXivD9d25w3",
    title: { en: "A payment held for a person", es: "Un pago retenido para que lo apruebe una persona" },
    text: {
      en: "Anything above $0.005 needed a person’s approval. Nothing was signed while it waited.",
      es: "Todo lo que pasara de $0.005 necesitaba que lo aprobara una persona. Mientras esperaba no se firmó nada.",
    },
  },
  {
    group: "stopped", expected: "valid", doc: heldWait,
    title: { en: "Held first, paid later", es: "Primero en espera, después pagado" },
    text: {
      en: "A person approved this one after it was held. Open it and use “Did it get paid anyway?”: Solana has the payment.",
      es: "A este lo aprobó una persona después de la espera. Ábrelo y usa “¿Se pagó de todos modos?”: Solana tiene el pago.",
    },
  },
  {
    group: "stopped", expected: "valid", doc: priceDeny,
    title: { en: "Refused, then paid for less", es: "Rechazado, y luego pagado más barato" },
    text: {
      en: "One cent was too much. The seller lowered the price and half a cent was paid, with the same order. Solana shows it as a similar payment, not this one.",
      es: "Un centavo era demasiado. El vendedor bajó el precio y se pagó medio centavo, con la misma orden. Solana lo muestra como un pago parecido, no como este.",
    },
  },
  {
    group: "caught", expected: "invalid", cid: SALE, edit: "amount",
    title: { en: "Someone changed the amount", es: "Alguien cambió el monto" },
    text: {
      en: "The first receipt, with its amount changed in this page after it was signed. Watch which lines break, and why.",
      es: "El primer recibo, con el monto cambiado en esta página después de firmarse. Mira qué líneas se rompen, y por qué.",
    },
  },
  {
    group: "caught", expected: "invalid", doc: directMemo, edit: "destination",
    title: { en: "Someone changed who got paid", es: "Alguien cambió a quién se le pagó" },
    text: {
      en: "The receipt now names another wallet. The chain still remembers where the money went.",
      es: "El recibo ahora nombra otra cartera. La cadena sigue recordando a dónde llegó el dinero.",
    },
  },
  {
    group: "caught", expected: "invalid", doc: directNoMemo, edit: "purpose",
    title: { en: "Someone changed what it was for", es: "Alguien cambió para qué fue" },
    text: {
      en: "The money matches, only the reason was rewritten. The chain cannot notice that. The payer’s signature does.",
      es: "El dinero coincide, solo se reescribió el motivo. La cadena no puede notarlo. La firma de quien pagó sí.",
    },
  },
  {
    group: "quantum", expected: "valid", cid: "QmeJ1CscYeUdbAvyxccXDYa337YxdNCizdwmvmTvLtPJ6w",
    title: { en: "A second, post-quantum signature", es: "Una segunda firma, post-cuántica" },
    text: {
      en: "Signed twice: with the wallet’s own key and with ML-DSA-44. The second key was registered on chain before the payment.",
      es: "Firmado dos veces: con la llave de la cartera y con ML-DSA-44. La segunda llave quedó registrada en la cadena antes del pago.",
    },
  },
  {
    group: "quantum", expected: "invalid", doc: pqTampered,
    title: { en: "One byte of that signature changed", es: "Un byte de esa firma, cambiado" },
    text: {
      en: "The wallet’s signature still holds, the post-quantum one does not. One failure is enough to say no.",
      es: "La firma de la cartera sigue bien, la post-cuántica no. Con una falla basta para decir que no.",
    },
  },
  {
    group: "quantum", expected: "invalid", doc: pqOtherKey,
    title: { en: "A good signature, by a key nobody registered", es: "Una firma correcta, de una llave que nadie registró" },
    text: {
      en: "The math is right and the answer is still no: the payer never registered that key.",
      es: "La cuenta sale bien y la respuesta sigue siendo no: quien pagó nunca registró esa llave.",
    },
  },
  {
    group: "quantum", expected: "invalid", doc: pqLate,
    title: { en: "A key registered after the payment", es: "Una llave registrada después del pago" },
    text: {
      en: "The key exists, but it was registered days after this payment. Signing backwards in time does not count.",
      es: "La llave existe, pero se registró días después de este pago. Firmar hacia atrás en el tiempo no cuenta.",
    },
  },
  {
    group: "other", expected: "foreign", cid: "QmNjcqmY3xCnHfpvj8KXj9ZhKFEzyrMmXEQ8jNfBkhpZMz",
    title: { en: "A receipt from another network", es: "Un recibo de otra red" },
    text: {
      en: "A payment on Avalanche Fuji. This page recognizes it and sends you to the page that checks Avalanche.",
      es: "Un pago en Avalanche Fuji. Esta página lo reconoce y te manda a la que comprueba Avalanche.",
    },
  },
];
