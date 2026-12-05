import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { statusDaDivergencia, type DivergenciaStatus } from "@/lib/delivery-divergencia-status";
import { definirTotalDoDia, removerAjusteDoDia } from "@/lib/delivery-ajuste-total";

type Tx = PrismaClient | Prisma.TransactionClient;
export { statusDaDivergencia, type DivergenciaStatus };

/** Divergências que ainda esperam a decisão da Administração, de todos os dias (as mais antigas primeiro). */
export async function divergenciasPendentes(tx: Tx) {
  const lista = await tx.motoboyClosing.findMany({
    where: { status: "ATIVO", divergenceStatus: "PENDENTE" },
    include: { motoboy: { select: { fullName: true, nickname: true } }, shift: { select: { businessDate: true } } },
    orderBy: [{ shift: { businessDate: "asc" } }, { createdAt: "asc" }],
  });
  return lista.map((c) => ({
    closingId: c.id, motoboyId: c.motoboyId, nome: c.motoboy.nickname || c.motoboy.fullName,
    data: c.shift.businessDate.toISOString().slice(0, 10),
    calculadoCents: c.calculatedCents, informadoCents: c.reportedCents, divergenciaCents: c.divergenceCents, justificativa: c.divergenceReason,
  }));
}

/**
 * Só a Administração decide a divergência de um fechamento:
 *  - APROVAR: vale o que o motoboy disse (o total do dia vira o valor informado);
 *  - MANTER: vale o que o sistema calculou;
 *  - AJUSTAR: a Administração define outro valor (obrigatório informar quanto).
 * O cálculo original e o que o motoboy informou nunca são apagados; a decisão e o motivo ficam no histórico.
 */
export async function decidirDivergencia(
  tx: Tx,
  p: { userId: string; closingId: string; decisao: "APROVAR" | "MANTER" | "AJUSTAR"; totalCents?: number; nota?: string | null }
) {
  const c = await tx.motoboyClosing.findUnique({ where: { id: p.closingId }, include: { shift: { select: { businessDate: true } } } });
  if (!c) throw new RegraDeliveryError("NAO_ENCONTRADO", "Fechamento não encontrado.");
  if (c.status !== "ATIVO") throw new RegraDeliveryError("JA_ANULADO", "Esse fechamento foi anulado.");
  if (c.divergenceCents === 0) throw new RegraDeliveryError("SEM_DIVERGENCIA", "Esse fechamento não tem divergência.");
  const nota = p.nota?.trim() ?? "";
  const data = c.shift.businessDate;

  let novoStatus: DivergenciaStatus;
  let finalCents: number | null = null;
  if (p.decisao === "APROVAR") {
    await definirTotalDoDia(tx, { userId: p.userId, data, motoboyId: c.motoboyId, totalCents: c.reportedCents, motivo: nota.length >= 3 ? nota : "Divergência aprovada pela Administração (vale o valor informado pelo motoboy)" });
    novoStatus = "APROVADA";
    finalCents = c.reportedCents;
  } else if (p.decisao === "AJUSTAR") {
    if (p.totalCents === undefined || !Number.isInteger(p.totalCents) || p.totalCents < 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Digite quanto o motoboy fez no dia.");
    if (nota.length < 3) throw new RegraDeliveryError("MOTIVO_OBRIGATORIO", "Explique por que o valor é esse.");
    await definirTotalDoDia(tx, { userId: p.userId, data, motoboyId: c.motoboyId, totalCents: p.totalCents, motivo: nota });
    novoStatus = "AJUSTADA";
    finalCents = p.totalCents;
  } else {
    // Vale o que o sistema calculou: se já havia um ajuste de valor desse dia, ele é desfeito.
    const ajuste = await tx.motoboyDayAdjustment.findUnique({ where: { shiftId_motoboyId: { shiftId: c.shiftId, motoboyId: c.motoboyId } } });
    if (ajuste) await removerAjusteDoDia(tx, { userId: p.userId, data, motoboyId: c.motoboyId, motivo: nota.length >= 3 ? nota : "Divergência: vale o valor calculado pelo sistema" });
    novoStatus = "MANTIDA";
    finalCents = c.calculatedCents;
  }

  const up = await tx.motoboyClosing.update({
    where: { id: c.id },
    data: { divergenceStatus: novoStatus, divergenceDecidedById: p.userId, divergenceDecidedAt: new Date(), divergenceDecisionNote: nota || null },
  });
  await logAudit(tx, {
    actorId: p.userId, action: "MOTOBOY_DIVERGENCE_DECIDED", targetType: "MotoboyClosing", targetId: c.id,
    metadata: { motoboyId: c.motoboyId, data: data.toISOString().slice(0, 10), decisao: p.decisao, status: novoStatus, calculadoCents: c.calculatedCents, informadoCents: c.reportedCents, finalCents, nota: nota || null },
  });
  return up;
}
