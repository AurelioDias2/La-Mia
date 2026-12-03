import { Prisma } from "@prisma/client";
import { erro, estornarVarios, isoDia, dataOperacional, registrarSaida, type Tx } from "@/lib/estoque-core";
import { D, type Unidade } from "@/lib/estoque-unidades";

// Baixa diária: no fim do dia a equipe lança, de uma vez, o que saiu sem registro (uso do dia, perdas…).
// A tela mostra o que JÁ foi registrado no dia (vendas manuais, consumo de produção) para ninguém baixar duas vezes.

export async function baixaDoDia(tx: Tx, diaTxt?: string | null) {
  const dia = dataOperacional(diaTxt);
  const movs = await tx.stockMovement.findMany({
    where: { operationalDate: dia, kind: { in: ["SAIDA", "PRODUCAO_CONSUMO"] }, reversedBy: null },
    include: { item: true }, orderBy: { createdAt: "asc" },
  });
  const jaRegistrados = new Map<string, { itemId: string; nome: string; unidade: Unidade; total: Prisma.Decimal; porOrigem: Record<string, Prisma.Decimal> }>();
  for (const m of movs) {
    const origem = m.refType === "BAIXA_DIARIA" ? "BAIXA_DIARIA" : m.kind === "PRODUCAO_CONSUMO" ? "PRODUCAO" : (m.reason ?? "SAIDA");
    const g = jaRegistrados.get(m.itemId) ?? { itemId: m.itemId, nome: m.item.name, unidade: m.item.unit as Unidade, total: D(0), porOrigem: {} };
    g.total = g.total.add(m.quantity.abs());
    g.porOrigem[origem] = (g.porOrigem[origem] ?? D(0)).add(m.quantity.abs());
    jaRegistrados.set(m.itemId, g);
  }
  const jaFeita = movs.some((m) => m.refType === "BAIXA_DIARIA");
  return {
    dia: isoDia(dia), jaFeita,
    registrados: [...jaRegistrados.values()].map((g) => ({ itemId: g.itemId, nome: g.nome, unidade: g.unidade, total: g.total.toString(), porOrigem: Object.fromEntries(Object.entries(g.porOrigem).map(([k, v]) => [k, v.toString()])), daBaixaDiaria: !!g.porOrigem["BAIXA_DIARIA"] })),
  };
}

/** Confirma várias saídas de uma vez. Item que já teve baixa diária nesse dia é recusado (a menos que se confirme repetir). */
export async function confirmarBaixaDiaria(tx: Tx, p: { userId: string; dia?: string | null; chave?: string | null; permitirRepetir?: boolean; linhas: { itemId: string; quantity: Prisma.Decimal; unit?: Unidade; note?: string | null }[] }) {
  const dia = dataOperacional(p.dia);
  if (dia.getTime() > dataOperacional().getTime()) throw erro("DATA_FUTURA", "Não dá pra dar baixa em um dia que ainda não chegou.");
  if (!p.permitirRepetir) {
    const ja = await tx.stockMovement.findMany({ where: { refType: "BAIXA_DIARIA", refId: isoDia(dia), itemId: { in: p.linhas.map((l) => l.itemId) }, reversedBy: null, kind: "SAIDA" }, include: { item: true } });
    if (ja.length) throw erro("BAIXA_JA_FEITA", `Já existe baixa diária de ${[...new Set(ja.map((m) => m.item.name))].join(", ")} nesse dia. Para não baixar duas vezes, retire da lista (ou confirme que é outra saída).`);
  }
  return registrarSaida(tx, { userId: p.userId, reason: "USO_DIARIO", operationalDate: isoDia(dia), chave: p.chave, refType: "BAIXA_DIARIA", refId: isoDia(dia), linhas: p.linhas });
}

/** Reabrir o dia (autorizado): estorna todas as baixas diárias daquele dia. */
export async function reabrirBaixaDiaria(tx: Tx, p: { userId: string; dia: string; motivo: string }) {
  const movs = await tx.stockMovement.findMany({ where: { refType: "BAIXA_DIARIA", refId: p.dia, kind: "SAIDA", reversedBy: null }, select: { id: true } });
  if (!movs.length) throw erro("NADA_A_REABRIR", "Não há baixa diária ativa nesse dia.");
  if (p.motivo.trim().length < 3) throw erro("MOTIVO_OBRIGATORIO", "Explique o motivo de reabrir o dia.");
  return estornarVarios(tx, movs.map((m) => m.id), p.userId, p.motivo.trim());
}
