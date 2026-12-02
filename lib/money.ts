// Dinheiro sempre em centavos (Int) — nunca Float — pra somar sem erro de
// arredondamento. Estas funções só convertem de/para o texto que a pessoa digita.

/** "1.234,56", "R$ 100", "8,5", "100.50" -> centavos. Retorna null se inválido ou negativo. */
export function parseBRL(texto: string): number | null {
  let s = texto.replace(/R\$/gi, "").replace(/\s/g, "");
  if (!s || s.startsWith("-")) return null;

  if (s.includes(",")) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    // "1.234" sem vírgula = mil duzentos e trinta e quatro (milhar), não 1,234.
    s = s.replace(/\./g, "");
  }

  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const reais = Number(m[1]);
  const centavos = Number((m[2] ?? "").padEnd(2, "0") || "0");
  const total = reais * 100 + centavos;
  return Number.isSafeInteger(total) ? total : null;
}

const formatter = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** 123456 -> "R$ 1.234,56" */
export function formatBRL(cents: number): string {
  return formatter.format(cents / 100);
}
