import { Prisma } from "@prisma/client";

// Unidades e conversões. Quantidades são sempre Decimal (nunca float): 0,1 + 0,2 tem que dar 0,3.
export const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
export const ZERO = D(0);

export type Unidade = "KG" | "G" | "L" | "ML" | "UN";
export const ROTULO_UNIDADE: Record<Unidade, string> = { KG: "kg", G: "g", L: "L", ML: "mL", UN: "un" };
const FAMILIA: Record<Unidade, "MASSA" | "VOLUME" | "UNIDADE"> = { KG: "MASSA", G: "MASSA", L: "VOLUME", ML: "VOLUME", UN: "UNIDADE" };
// quanto vale 1 da unidade na unidade-base da família (g, mL, un)
const FATOR: Record<Unidade, number> = { KG: 1000, G: 1, L: 1000, ML: 1, UN: 1 };

export class UnidadeIncompativelError extends Error {}

/** Converte entre unidades da mesma família (kg↔g, L↔mL). Peso↔volume e unidade↔peso são bloqueados (sem regra de densidade). */
export function converter(qtd: Prisma.Decimal.Value, de: Unidade, para: Unidade): Prisma.Decimal {
  if (de === para) return D(qtd);
  if (FAMILIA[de] !== FAMILIA[para]) {
    throw new UnidadeIncompativelError(`Não dá para converter ${ROTULO_UNIDADE[de]} em ${ROTULO_UNIDADE[para]} sem uma regra de conversão (peso e volume são coisas diferentes).`);
  }
  return D(qtd).mul(FATOR[de]).div(FATOR[para]);
}

/** Texto digitado ("1,5", "2.000,25") → Decimal. Aceita vírgula. null se inválido. */
export function lerQuantidade(t: string | number | null | undefined): Prisma.Decimal | null {
  if (t === null || t === undefined) return null;
  // Tolera a unidade digitada junto ("25 kg", "1,5 L", "12 un"): só o número conta.
  let s = String(t).trim().replace(/^r\$/i, "").replace(/\s*(kg|quilos?|gramas?|gr|g|litros?|lt|l|ml|unidades?|unid|und|un)\.?$/i, "").replace(/\s/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const d = D(s);
  return d.decimalPlaces() > 4 ? d.toDecimalPlaces(4) : d;
}

/** 19 → "19", 2.5 → "2,5" (sem zeros sobrando), com a unidade. */
export function fmtQtd(v: Prisma.Decimal.Value | null | undefined, un?: Unidade): string {
  if (v === null || v === undefined) return "—";
  const n = D(v).toDecimalPlaces(4);
  const [i, f] = n.toFixed().split(".");
  const milhar = i.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${milhar}${f ? "," + f : ""}${un ? " " + ROTULO_UNIDADE[un] : ""}`;
}

/** Minúsculas, sem acento, espaços normalizados: "Farinha de Trigó" → "farinha de trigo". */
export function normalizarBusca(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
