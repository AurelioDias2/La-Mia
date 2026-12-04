import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { calcularMotoboyDoExpediente, totalCalculado } from "@/lib/delivery-fechamento";

type Tx = PrismaClient | Prisma.TransactionClient;

/** Ajustes do dia (só da Administração): motoboyId → diferença em centavos somada ao total que o sistema calculou. */
export async function ajustesDoExpediente(tx: Tx, shiftId: string) {
  const lista = await tx.motoboyDayAdjustment.findMany({ where: { shiftId } });
  return new Map(lista.map((a) => [a.motoboyId, a]));
}

/** Total que o SISTEMA calcula pro motoboy no dia, sem o ajuste da Administração (mesma conta do relatório). */
export async function totalBaseDoDia(tx: Tx, shiftId: string, motoboyId: string) {
  const [calc, fechamento] = await Promise.all([
    calcularMotoboyDoExpediente(tx, shiftId, motoboyId),
    tx.motoboyClosing.findFirst({ where: { shiftId, motoboyId, status: "ATIVO" } }),
  ]);
  return fechamento ? totalCalculado(calc, fechamento.siteFeesCents, fechamento.fuelAidCents) : totalCalculado(calc, 0, calc.ajudaCombustivelCents);
}

/**
 * Só a Administração: define o TOTAL do dia de um motoboy. Guarda a diferença em relação ao que o sistema calculou
 * (o cálculo original continua intacto e aparece no relatório). Dá pra mudar de novo ou voltar ao calculado.
 */
export async function definirTotalDoDia(tx: Tx, p: { userId: string; data: Date; motoboyId: string; totalCents: number; motivo: string }) {
  const motivo = p.motivo.trim();
  if (motivo.length < 3) throw new RegraDeliveryError("MOTIVO_OBRIGATORIO", "Explique o motivo da mudança do valor.");
  if (!Number.isInteger(p.totalCents) || p.totalCents < 0) throw new RegraDeliveryError("VALOR_INVALIDO", "O total do dia não pode ser negativo.");
  const shift = await tx.deliveryShift.findUnique({ where: { businessDate: p.data }, select: { id: true } });
  if (!shift) throw new RegraDeliveryError("SEM_EXPEDIENTE", "Não há expediente nesse dia.");
  const motoboy = await tx.motoboy.findUnique({ where: { id: p.motoboyId }, select: { id: true } });
  if (!motoboy) throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Motoboy inexistente.");

  const baseCents = await totalBaseDoDia(tx, shift.id, p.motoboyId);
  const deltaCents = p.totalCents - baseCents;
  const anterior = await tx.motoboyDayAdjustment.findUnique({ where: { shiftId_motoboyId: { shiftId: shift.id, motoboyId: p.motoboyId } } });
  if (deltaCents === 0) {
    // Igual ao calculado: é o mesmo que não ter ajuste.
    if (anterior) await removerAjusteDoDia(tx, { userId: p.userId, data: p.data, motoboyId: p.motoboyId, motivo });
    return { deltaCents: 0, baseCents, finalCents: baseCents };
  }
  const dados = { deltaCents, finalCents: p.totalCents, baseCents, reason: motivo, createdById: p.userId };
  const ajuste = anterior
    ? await tx.motoboyDayAdjustment.update({ where: { id: anterior.id }, data: dados })
    : await tx.motoboyDayAdjustment.create({ data: { shiftId: shift.id, motoboyId: p.motoboyId, ...dados } });
  await logAudit(tx, {
    actorId: p.userId, action: "MOTOBOY_DAY_TOTAL_ADJUSTED", targetType: "MotoboyDayAdjustment", targetId: ajuste.id,
    metadata: { motoboyId: p.motoboyId, data: p.data.toISOString().slice(0, 10), baseCents, deltaCents, finalCents: p.totalCents, anteriorFinalCents: anterior?.finalCents ?? null, motivo },
  });
  return { deltaCents, baseCents, finalCents: p.totalCents };
}

/** Só a Administração: volta o total do dia pro valor calculado pelo sistema. Fica no histórico. */
export async function removerAjusteDoDia(tx: Tx, p: { userId: string; data: Date; motoboyId: string; motivo: string }) {
  const shift = await tx.deliveryShift.findUnique({ where: { businessDate: p.data }, select: { id: true } });
  const ajuste = shift ? await tx.motoboyDayAdjustment.findUnique({ where: { shiftId_motoboyId: { shiftId: shift.id, motoboyId: p.motoboyId } } }) : null;
  if (!ajuste) throw new RegraDeliveryError("SEM_AJUSTE", "Esse dia não tem valor ajustado.");
  await tx.motoboyDayAdjustment.delete({ where: { id: ajuste.id } });
  await logAudit(tx, {
    actorId: p.userId, action: "MOTOBOY_DAY_TOTAL_RESET", targetType: "MotoboyDayAdjustment", targetId: ajuste.id,
    metadata: { motoboyId: p.motoboyId, data: p.data.toISOString().slice(0, 10), deltaCents: ajuste.deltaCents, finalCents: ajuste.finalCents, motivo: p.motivo.trim() || null },
  });
}
