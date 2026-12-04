import { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { aplicarMovimentos, dataOperacional, erro, escolherLocal, isoDia, quantidadeNaUnidadeDoItem, type Tx } from "@/lib/estoque-core";
import { lerConfig } from "@/lib/estoque-config";
import { D, ZERO, type Unidade } from "@/lib/estoque-unidades";

export const MOTIVOS_PERDA = ["VENCIMENTO", "QUEIMADO", "ERRO_PRODUCAO", "CONTAMINACAO", "QUEDA", "QUEBRA", "AVARIA", "QUALIDADE", "DESCONGELAMENTO", "EXCESSO", "DESCARTE"] as const;
export const ROTULO_PERDA: Record<string, string> = {
  VENCIMENTO: "Vencimento", QUEIMADO: "Queimado", ERRO_PRODUCAO: "Erro de produção", CONTAMINACAO: "Contaminação", QUEDA: "Queda", QUEBRA: "Quebra", AVARIA: "Avaria",
  QUALIDADE: "Fora do padrão de qualidade", DESCONGELAMENTO: "Descongelamento indevido", EXCESSO: "Excesso de produção", DESCARTE: "Descarte",
};

const custoUnitario = (it: { avgCostCents: number | null; costCents: number | null }) => it.avgCostCents ?? it.costCents ?? null;

async function baixarPerda(tx: Tx, perdaId: string, userId: string) {
  const l = await tx.stockLoss.findUniqueOrThrow({ where: { id: perdaId } });
  await aplicarMovimentos(tx, [{
    itemId: l.itemId, locationId: l.locationId, lotId: l.lotId, quantity: l.quantity.neg(), kind: "SAIDA", reason: l.lotId || l.reason !== "VENCIMENTO" ? "PERDA" : "VENCIMENTO",
    note: `${ROTULO_PERDA[l.reason] ?? l.reason}${l.note ? `: ${l.note}` : ""}`, operationalDate: l.operationalDate, userId, refType: "PERDA", refId: l.id, idempotencyKey: `perda:${l.id}`,
    costCents: l.costCents != null && l.quantity.gt(0) ? Math.round(l.costCents / l.quantity.toNumber()) : null,
  }]);
}

/**
 * Perda de verdade (diferente da baixa diária de consumo). O valor é quantidade × custo médio (ou último custo). Acima do limite
 * configurado, quem não é Gestor deixa a perda PENDENTE: o saldo só baixa quando a Administração/Gestão aprova.
 */
export async function registrarPerda(tx: Tx, p: {
  userId: string; gestor: boolean; itemId: string; quantity: Prisma.Decimal; unit?: Unidade | null; reason: string; note?: string | null; lotId?: string | null;
  locationId?: string | null; dia?: string | null; sectorId?: string | null; photo?: Buffer | null; photoMime?: string | null;
}) {
  if (!(MOTIVOS_PERDA as readonly string[]).includes(p.reason)) throw erro("MOTIVO_INVALIDO", "Escolha o motivo da perda.");
  if (p.quantity.lte(0)) throw erro("QUANTIDADE_INVALIDA", "A quantidade da perda precisa ser maior que zero.");
  const it = await tx.stockItem.findUnique({ where: { id: p.itemId } });
  if (!it) throw erro("NAO_ENCONTRADO", "Item não encontrado.");
  if (!it.controlled) throw erro("ITEM_NAO_CONTROLADO", `${it.name} não controla saldo.`);
  const qtd = await quantidadeNaUnidadeDoItem(tx, p.itemId, p.quantity, p.unit);
  const loc = await escolherLocal(tx, p.locationId);
  if (p.lotId) {
    const lote = await tx.stockLot.findFirst({ where: { id: p.lotId, itemId: p.itemId } });
    if (!lote) throw erro("LOTE_INVALIDO", "Esse lote não é desse item.");
  }
  const unit = custoUnitario(it);
  const valor = unit != null ? qtd.mul(unit).round().toNumber() : null;
  const cfg = await lerConfig(tx);
  const precisaAprovar = !p.gestor && valor != null && valor > cfg.limitePerdaCents;
  // Sem custo cadastrado não dá pra medir o tamanho da perda: quem não é Gestor deixa pendente em vez de passar sem olhar.
  const perda = await tx.stockLoss.create({
    data: {
      itemId: p.itemId, lotId: p.lotId ?? null, locationId: loc.id, quantity: qtd, reason: p.reason, note: p.note?.trim() || null, costCents: valor,
      status: precisaAprovar || (!p.gestor && valor == null) ? "PENDENTE" : "EFETIVADA", photo: p.photo ?? null, photoMime: p.photoMime ?? null, sectorId: p.sectorId ?? null,
      createdById: p.userId, operationalDate: dataOperacional(p.dia),
    },
  });
  if (perda.status === "EFETIVADA") await baixarPerda(tx, perda.id, p.userId);
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_PERDA_REGISTRADA", targetType: "StockLoss", targetId: perda.id, metadata: { item: it.name, quantidade: qtd.toString(), motivo: p.reason, valorCents: valor, status: perda.status } });
  return { id: perda.id, status: perda.status, valorCents: valor, limiteCents: cfg.limitePerdaCents };
}

export async function resolverPerda(tx: Tx, p: { id: string; userId: string; aprovar: boolean; nota?: string | null }) {
  const perda = await tx.stockLoss.findUnique({ where: { id: p.id } });
  if (!perda) throw erro("NAO_ENCONTRADA", "Perda não encontrada.");
  if (perda.status !== "PENDENTE") throw erro("JA_RESOLVIDA", "Essa perda já foi resolvida.");
  if (!p.aprovar && (p.nota?.trim().length ?? 0) < 3) throw erro("MOTIVO_OBRIGATORIO", "Explique o motivo de recusar.");
  await tx.stockLoss.update({ where: { id: p.id }, data: { status: p.aprovar ? "EFETIVADA" : "RECUSADA", resolvedById: p.userId, resolvedAt: new Date(), resolutionNote: p.nota?.trim() || null } });
  if (p.aprovar) await baixarPerda(tx, p.id, p.userId);
  await logAudit(tx, { actorId: p.userId, action: p.aprovar ? "ESTOQUE_PERDA_APROVADA" : "ESTOQUE_PERDA_RECUSADA", targetType: "StockLoss", targetId: p.id, metadata: { nota: p.nota ?? null } });
}

export type FiltroPerdas = { status?: string | null; de?: string | null; ate?: string | null; motivo?: string | null; itemId?: string | null; sectorId?: string | null; userId?: string | null };

export async function listarPerdas(tx: Tx, f: FiltroPerdas, verCustos: boolean) {
  const where: Prisma.StockLossWhereInput = {};
  if (f.status) where.status = f.status;
  if (f.motivo) where.reason = f.motivo;
  if (f.itemId) where.itemId = f.itemId;
  if (f.sectorId) where.locationId = f.sectorId;
  if (f.userId) where.createdById = f.userId;
  if (f.de || f.ate) where.operationalDate = { ...(f.de ? { gte: dataOperacional(f.de) } : {}), ...(f.ate ? { lte: dataOperacional(f.ate) } : {}) };
  const rows = await tx.stockLoss.findMany({ where, orderBy: { createdAt: "desc" }, take: 300, select: { id: true, itemId: true, lotId: true, locationId: true, quantity: true, reason: true, note: true, costCents: true, status: true, photoMime: true, createdById: true, createdAt: true, operationalDate: true, resolvedAt: true, resolutionNote: true, resolvedById: true } });
  const itens = new Map((await tx.stockItem.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.itemId))] } }, select: { id: true, name: true, unit: true } })).map((i) => [i.id, i]));
  const locais = new Map((await tx.stockLocation.findMany({ select: { id: true, name: true } })).map((l) => [l.id, l.name]));
  const users = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  const total = rows.filter((r) => r.status !== "RECUSADA").reduce((a, r) => a + (r.costCents ?? 0), 0);
  return {
    perdas: rows.map((r) => ({
      id: r.id, item: itens.get(r.itemId)?.name ?? "?", unidade: itens.get(r.itemId)?.unit ?? "UN", quantity: r.quantity.toString(), motivo: r.reason, motivoRotulo: ROTULO_PERDA[r.reason] ?? r.reason, observacao: r.note,
      valorCents: verCustos ? r.costCents : null, status: r.status, temFoto: !!r.photoMime, local: locais.get(r.locationId) ?? "?", usuario: users.get(r.createdById) ?? "?", dia: isoDia(r.operationalDate), registradoEm: r.createdAt.toISOString(), resolucao: r.resolutionNote,
    })),
    totalCents: verCustos ? total : null,
  };
}

export { ZERO, D };
