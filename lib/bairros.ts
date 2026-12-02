/** minúsculas, sem acento, sem pontuação, espaços colapsados ("P. do Farol" ~ "p do farol"). */
export function normalizarTexto(t: string): string {
  return t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type BairroBuscavel = { id: string; name: string; aliases: string[] };

/**
 * Sugestões de bairro pra uma busca, melhores primeiro (igual > começa com >
 * contém). Devolve TODAS as candidatas — a tela sempre pede pra pessoa
 * escolher; o sistema nunca escolhe sozinho quando há dúvida entre dois.
 */
export function buscarBairros<T extends BairroBuscavel>(bairros: T[], consulta: string): T[] {
  const q = normalizarTexto(consulta);
  if (!q) return [];
  const pontuados: { b: T; score: number }[] = [];
  for (const b of bairros) {
    let melhor = 0;
    for (const nome of [b.name, ...b.aliases]) {
      const n = normalizarTexto(nome);
      if (n === q) melhor = Math.max(melhor, 3);
      else if (n.startsWith(q)) melhor = Math.max(melhor, 2);
      else if (n.includes(q)) melhor = Math.max(melhor, 1);
    }
    if (melhor > 0) pontuados.push({ b, score: melhor });
  }
  return pontuados
    .sort((a, c) => c.score - a.score || a.b.name.localeCompare(c.b.name, "pt-BR"))
    .map((p) => p.b);
}

/** O único bairro cujo nome ou apelido é IGUAL ao texto (sem acento/caixa). Se houver 0 ou 2+, devolve null: nunca escolhe quando há dúvida. */
export function bairroExato<T extends BairroBuscavel>(bairros: T[], texto: string): T | null {
  const q = normalizarTexto(texto);
  if (!q) return null;
  const iguais = bairros.filter((b) => [b.name, ...b.aliases].some((n) => normalizarTexto(n) === q));
  return iguais.length === 1 ? iguais[0] : null;
}
