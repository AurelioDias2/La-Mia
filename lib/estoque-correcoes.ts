import { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { aplicarMovimentos, erro, estornarVarios, isoDia, type Tx } from "@/lib/estoque-core";
import { ZERO } from "@/lib/estoque-unidades";

// Correção de lançamento errado: quem registrou PEDE (o operador não apaga nada). A Administração aprova →
// o sistema estorna o lançamento original (fica no histórico) e lança o certo. Nada é editado por cima.

const TIPOS_CORRIGIVEIS = ["ENTRADA", "SAIDA"];

export async function pedirCorrecao(tx: Tx, p: { userId: string; movementId: string; correctQty: Prisma.Decimal; reason: string; observation?: string | null; correctNote?: string | null }) {
  const m = await tx.stockMovement.findUnique({ where: { id: p.movementId } });
  if (!m) throw erro("NAO_ENCONTRADO", "Lançamento não encontrado.");
  if (!TIPOS_CORRIGIVEIS.includes(m.kind)) throw erro("NAO_CORRIGIVEL", "Só entradas e saídas simples podem ser corrigidas por aqui (produção, transferência e inventário têm tela própria).");
  if (m.refType === "PRODUCAO" || m.reason === "ESTORNO") throw erro("NAO_CORRIGIVEL", "Esse lançamento veio de uma produção/estorno: corrija pela tela da produção.");
  if (await tx.stockMovement.findFirst({ where: { reversesId: m.id } })) throw erro("JA_ESTORNADO", "Esse lançamento já foi estornado/corrigido.");
  if (p.correctQty.lt(0)) throw erro("QUANTIDADE_INVALIDA", "A quantidade certa não pode ser negativa (use 0 para anular o lançamento).");
  if (p.reason.trim().length < 3) throw erro("MOTIVO_OBRIGATORIO", "Explique o motivo da correção.");
  const pendente = await tx.stockCorrection.findFirst({ where: { movementId: m.id, status: "PENDENTE" } });
  if (pendente) throw erro("CORRECAO_PENDENTE", "Já existe um pedido de correção aguardando para esse lançamento.");
  const c = await tx.stockCorrection.create({ data: { movementId: m.id, requestedById: p.userId, correctQty: p.correctQty, correctNote: p.correctNote?.trim() || null, reason: p.reason.trim(), observation: p.observation?.trim() || null } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_CORRECAO_PEDIDA", targetType: "StockCorrection", targetId: c.id, metadata: { movimento: m.id, certa: p.correctQty.toString() } });
  return c;
}

export async function resolverCorrecao(tx: Tx, p: { id: string; userId: string; aprovar: boolean; nota?: string | null }) {
  const c = await tx.stockCorrection.findUnique({ where: { id: p.id } });
  if (!c) throw erro("NAO_ENCONTRADA", "Pedido não encontrado.");
  if (c.status !== "PENDENTE") throw erro("JA_RESOLVIDA", "Esse pedido já foi resolvido.");
  if (!p.aprovar) {
    if ((p.nota?.trim().length ?? 0) < 3) throw erro("MOTIVO_OBRIGATORIO", "Explique o motivo de recusar.");
    await tx.stockCorrection.update({ where: { id: c.id }, data: { status: "RECUSADA", resolvedById: p.userId, resolvedAt: new Date(), resolutionNote: p.nota!.trim() } });
    await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_CORRECAO_RECUSADA", targetType: "StockCorrection", targetId: c.id });
    return { ids: [] as string[] };
  }
  const m = await tx.stockMovement.findUniqueOrThrow({ where: { id: c.movementId } });
  const motivo = `Correção: ${c.reason}`;
  const estornos = await estornarVarios(tx, [m.id], p.userId, motivo);
  const novos: string[] = [];
  const certa = c.correctQty ?? ZERO;
  if (certa.gt(0)) {
    const sinal = m.quantity.gt(0) ? certa : certa.neg();
    const r = await aplicarMovimentos(tx, [{
      itemId: m.itemId, locationId: m.locationId, lotId: m.lotId, quantity: sinal, kind: m.kind, reason: m.reason, origin: m.origin, note: `Correção do lançamento original (${c.reason})`,
      operationalDate: m.operationalDate, userId: p.userId, refType: m.refType, refId: m.refId, groupId: m.groupId, idempotencyKey: `correcao:${c.id}`,
    }]);
    novos.push(...r.criados.map((x) => x.id));
  }
  const ids = [...estornos.map((e) => e.id), ...novos];
  await tx.stockCorrection.update({ where: { id: c.id }, data: { status: "APROVADA", resolvedById: p.userId, resolvedAt: new Date(), resolutionNote: p.nota?.trim() || null, resultMovementIds: ids } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_CORRECAO_APROVADA", targetType: "StockCorrection", targetId: c.id, metadata: { movimentos: ids } });
  return { ids };
}

export async function listarCorrecoes(tx: Tx, f: { status?: string | null; userId?: string | null }) {
  const rows = await tx.stockCorrection.findMany({ where: { ...(f.status ? { status: f.status } : {}), ...(f.userId ? { requestedById: f.userId } : {}) }, orderBy: { createdAt: "desc" }, take: 200 });
  const movs = new Map((await tx.stockMovement.findMany({ where: { id: { in: rows.map((r) => r.movementId) } }, include: { item: true, location: true, lot: true } })).map((m) => [m.id, m]));
  const users = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.requestedById, r.resolvedById].filter((x): x is string => !!x)))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  return rows.map((r) => {
    const m = movs.get(r.movementId);
    return {
      id: r.id, status: r.status, motivo: r.reason, observacao: r.observation, quantidadeCerta: r.correctQty?.toString() ?? null, pedidoPor: users.get(r.requestedById) ?? "?", criadoEm: r.createdAt.toISOString(),
      resolvidoPor: r.resolvedById ? users.get(r.resolvedById) ?? "?" : null, resolucao: r.resolutionNote,
      lancamento: m ? { id: m.id, item: m.item.name, unidade: m.item.unit, tipo: m.kind, quantidade: m.quantity.toString(), local: m.location.name, lote: m.lot?.code ?? null, dia: isoDia(m.operationalDate), motivo: m.reason } : null,
    };
  });
}
