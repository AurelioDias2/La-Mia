import { Prisma } from "@prisma/client";
import { dataOperacional, isoDia, ROTULO_MOTIVO, type Tx } from "@/lib/estoque-core";
import { ZERO } from "@/lib/estoque-unidades";

export type FiltroExtrato = { itemId: string; de?: string | null; ate?: string | null; locationId?: string | null; lotId?: string | null; tipo?: string | null; userId?: string | null };

/**
 * Extrato do item: cada movimentação com o saldo anterior e o posterior (da mesma seleção de local/lote), o usuário, o motivo e o documento de origem.
 * O saldo corrido é calculado do início do histórico, então o “saldo anterior” da primeira linha do período é o saldo real, não zero.
 */
export async function extratoDoItem(tx: Tx, f: FiltroExtrato, verCustos: boolean) {
  const where: Prisma.StockMovementWhereInput = { itemId: f.itemId, ...(f.locationId ? { locationId: f.locationId } : {}), ...(f.lotId ? { lotId: f.lotId } : {}) };
  const todas = await tx.stockMovement.findMany({ where, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { location: true, lot: true, reversedBy: { select: { id: true } } } });
  const de = f.de ? dataOperacional(f.de) : null;
  const ate = f.ate ? dataOperacional(f.ate) : null;
  const users = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(todas.map((m) => m.userId).filter((x): x is string => !!x))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  let corrido = ZERO;
  const linhas = [];
  for (const m of todas) {
    const antes = corrido;
    corrido = corrido.add(m.quantity);
    if (de && m.operationalDate < de) continue;
    if (ate && m.operationalDate > ate) continue;
    if (f.tipo && m.kind !== f.tipo) continue;
    if (f.userId && m.userId !== f.userId) continue;
    linhas.push({
      id: m.id, quando: m.createdAt.toISOString(), dia: isoDia(m.operationalDate), tipo: m.kind, quantidade: m.quantity.toString(), saldoAnterior: antes.toString(), saldoPosterior: corrido.toString(),
      motivo: ROTULO_MOTIVO[m.reason ?? ""] ?? m.reason, observacao: m.note, origem: m.origin, destino: m.destination, local: m.location.name, lote: m.lot?.code ?? null, usuario: m.userId ? users.get(m.userId) ?? "?" : "sistema",
      documento: m.refType ? { tipo: m.refType, id: m.refId } : null, estornado: !!m.reversedBy, ehEstorno: m.kind === "ESTORNO", custoCents: verCustos ? m.costCents : null,
    });
  }
  return { linhas: linhas.reverse(), saldoAtual: corrido.toString() };
}

/** O que a própria pessoa lançou (base do “Minhas movimentações” e do pedido de correção). */
export async function minhasMovimentacoes(tx: Tx, p: { userId: string; de?: string | null; ate?: string | null }) {
  const desde = p.de ? dataOperacional(p.de) : new Date(dataOperacional().getTime() - 14 * 86400000);
  const rows = await tx.stockMovement.findMany({
    where: { userId: p.userId, operationalDate: { gte: desde, ...(p.ate ? { lte: dataOperacional(p.ate) } : {}) } }, orderBy: { createdAt: "desc" }, take: 300,
    include: { item: { select: { name: true, unit: true } }, location: true, lot: true, reversedBy: { select: { id: true } } },
  });
  const pendentes = new Set((await tx.stockCorrection.findMany({ where: { movementId: { in: rows.map((r) => r.id) }, status: "PENDENTE" }, select: { movementId: true } })).map((c) => c.movementId));
  return rows.map((m) => ({
    id: m.id, quando: m.createdAt.toISOString(), dia: isoDia(m.operationalDate), item: m.item.name, unidade: m.item.unit, tipo: m.kind, quantidade: m.quantity.toString(), motivo: ROTULO_MOTIVO[m.reason ?? ""] ?? m.reason,
    destino: m.destination, local: m.location.name, lote: m.lot?.code ?? null, estornado: !!m.reversedBy,
    corrigivel: ["ENTRADA", "SAIDA"].includes(m.kind) && !m.reversedBy && m.refType !== "PRODUCAO" && m.reason !== "ESTORNO", correcaoPendente: pendentes.has(m.id),
  }));
}
