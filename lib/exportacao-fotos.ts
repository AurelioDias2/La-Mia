// Fotos nos relatórios: junta as fotos citadas, reduz (a Vercel limita a resposta a ~4,5 MB) e entrega pros renderizadores.
import sharp from "sharp";
import type { Documento, FotosPreparadas } from "@/lib/exportacao";

/** Máximo de fotos por relatório (o excedente vira um aviso, com a lista completa em "Conferir fotos"). */
export const MAX_FOTOS_RELATORIO = 24;

export const idsDeFotos = (doc: Documento): string[] =>
  Array.from(new Set(doc.secoes.flatMap((s) => (s.tipo === "fotos" ? s.itens.map((i) => i.evidenceId) : []))));

/** Corta o excedente de fotos (na ordem das seções) e avisa quantas ficaram de fora. */
export function limitarFotos(doc: Documento, max = MAX_FOTOS_RELATORIO): Documento {
  let restante = max, fora = 0;
  const secoes = doc.secoes.map((s) => {
    if (s.tipo !== "fotos") return s;
    const itens = s.itens.slice(0, Math.max(0, restante));
    restante -= itens.length;
    fora += s.itens.length - itens.length;
    return { ...s, itens };
  });
  if (fora > 0) secoes.push({ tipo: "texto", titulo: "Atenção", paragrafos: [`${fora} foto(s) não couberam neste relatório (limite de ${max}). Veja todas em “Conferir fotos” no site.`] });
  return { ...doc, secoes };
}

/** Lê e reduz as fotos (JPEG ~560px, qualidade 60). Foto que não abrir fica de fora (o relatório mostra "foto indisponível"). */
export async function prepararFotos(ids: string[], carregar: (id: string) => Promise<Buffer | null>): Promise<FotosPreparadas> {
  const out: FotosPreparadas = new Map();
  for (const id of ids) {
    try {
      const original = await carregar(id);
      if (!original) continue;
      const { data, info } = await sharp(original).rotate().resize({ width: 560, withoutEnlargement: true }).jpeg({ quality: 60 }).toBuffer({ resolveWithObject: true });
      out.set(id, { jpeg: data, largura: info.width, altura: info.height });
    } catch { /* foto ilegível: segue sem ela */ }
  }
  return out;
}
