// Casamento aproximado de nomes digitados pelo cliente com o cardápio ("triplos" -> "Triplo Chocolate").

export const semAcento = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function radical(p: string): string {
  if (p.length > 4 && p.endsWith("ais")) return `${p.slice(0, -3)}al`;
  if (p.length > 4 && p.endsWith("oes")) return `${p.slice(0, -3)}ao`;
  if (p.length > 3 && p.endsWith("s")) return p.slice(0, -1);
  return p;
}

const IGNORAR = new Set(["de", "do", "da", "com", "e", "cookie", "cookies", "cookao", "cookoes", "mini", "minis", "sabor", "sabores", "a", "o", "as", "os", "um", "uma"]);

export function tokens(t: string): string[] {
  return semAcento(t)
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map(radical)
    .filter((p) => !IGNORAR.has(p));
}

export type Achado<T> = { item: T | null; candidatos: T[]; exato: boolean };

/**
 * Procura `texto` entre `opcoes`. Exato (mesmo texto normalizado) vence; senão vale quem contém todas as palavras do texto;
 * se houver vários, devolve o de nome mais curto marcando que há dúvida (a tela pede conferência).
 */
export function acharPorNome<T>(texto: string, opcoes: T[], nome: (o: T) => string): Achado<T> {
  const alvo = tokens(texto);
  if (alvo.length === 0) return { item: null, candidatos: [], exato: false };
  const chave = alvo.join(" ");
  const exatos = opcoes.filter((o) => tokens(nome(o)).join(" ") === chave);
  if (exatos.length === 1) return { item: exatos[0], candidatos: exatos, exato: true };
  const contem = opcoes.filter((o) => {
    const t = tokens(nome(o));
    return alvo.every((a) => t.includes(a));
  });
  if (contem.length === 1) return { item: contem[0], candidatos: contem, exato: false };
  if (contem.length > 1) {
    const ordenados = [...contem].sort((a, b) => tokens(nome(a)).length - tokens(nome(b)).length);
    // se o mais curto tem exatamente as palavras do texto, é ele; senão fica ambíguo
    return { item: ordenados[0], candidatos: ordenados, exato: false };
  }
  return { item: null, candidatos: [], exato: false };
}
