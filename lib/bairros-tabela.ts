import { normalizarTexto } from "@/lib/bairros";
import { parseBRL } from "@/lib/money";

export type ItemTabela = { name: string; feeCents: number };
export type Conflito = { name: string; taxasCents: number[] };

export type LeituraTabela = {
  itens: ItemTabela[]; // pronto pra importar (nome único, uma taxa só)
  conflitos: Conflito[]; // mesmo nome com taxas diferentes: NADA é importado, a Direção decide
  repetidos: string[]; // mesmo nome e mesma taxa repetidos (ignorados)
  ignoradas: { linha: string; motivo: string }[];
};

/**
 * Lê texto colado do tipo "* Calhau – R$ 12,00" (com ou sem marcador; travessão ou hífen).
 * Nunca escolhe sozinho entre taxas diferentes pro mesmo nome — vira conflito.
 */
export function lerTabelaBairros(texto: string): LeituraTabela {
  const porNome = new Map<string, { name: string; taxas: number[] }>();
  const ignoradas: LeituraTabela["ignoradas"] = [];
  const repetidos: string[] = [];

  for (const bruta of texto.split(/\r?\n/)) {
    const linha = bruta.replace(/^\s*[*\-•·]\s*/, "").trim();
    if (!linha) continue;
    const m = /^(.*\S)\s+[–—-]\s+R\$\s*([\d.,]+)\s*$/.exec(linha);
    if (!m) {
      // Títulos/cabeçalhos ("TAXAS DE ENTREGA ATUAIS") não são erro: só avisa.
      ignoradas.push({ linha, motivo: "Não parece \"Bairro – R$ valor\"" });
      continue;
    }
    const cents = parseBRL(m[2]);
    if (cents === null) {
      ignoradas.push({ linha, motivo: "Valor inválido" });
      continue;
    }
    const nome = m[1].trim();
    const chave = normalizarTexto(nome);
    const atual = porNome.get(chave);
    if (!atual) porNome.set(chave, { name: nome, taxas: [cents] });
    else if (atual.taxas.includes(cents)) repetidos.push(nome);
    else atual.taxas.push(cents);
  }

  const itens: ItemTabela[] = [];
  const conflitos: Conflito[] = [];
  for (const { name, taxas } of porNome.values()) {
    if (taxas.length === 1) itens.push({ name, feeCents: taxas[0] });
    else conflitos.push({ name, taxasCents: taxas });
  }
  return { itens, conflitos, repetidos, ignoradas };
}

export type ExistenteTabela = { name: string; aliases: string[]; internalFeeCents: number };
export type PlanoImportacao = {
  novos: ItemTabela[];
  jaExistemIguais: ItemTabela[];
  jaExistemDiferentes: (ItemTabela & { taxaAtualCents: number })[]; // NÃO altera: mostra pra Direção decidir
};

/** Compara a lista lida com o que já está cadastrado (por nome ou apelido, sem acento/caixa). */
export function planejarImportacao(itens: ItemTabela[], existentes: ExistenteTabela[]): PlanoImportacao {
  const idx = new Map<string, ExistenteTabela>();
  for (const e of existentes) for (const n of [e.name, ...e.aliases]) idx.set(normalizarTexto(n), e);
  const plano: PlanoImportacao = { novos: [], jaExistemIguais: [], jaExistemDiferentes: [] };
  for (const it of itens) {
    const e = idx.get(normalizarTexto(it.name));
    if (!e) plano.novos.push(it);
    else if (e.internalFeeCents === it.feeCents) plano.jaExistemIguais.push(it);
    else plano.jaExistemDiferentes.push({ ...it, taxaAtualCents: e.internalFeeCents });
  }
  return plano;
}
