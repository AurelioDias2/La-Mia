import { Prisma, PrismaClient } from "@prisma/client";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { relatorioTodosMotoboys } from "@/lib/delivery-relatorio-motoboy";

type Tx = PrismaClient | Prisma.TransactionClient;

/** Dias recentes que têm expediente (pra escolher o dia nas telas de valores). */
export async function diasComExpediente(tx: Tx, limite = 60) {
  const lista = await tx.deliveryShift.findMany({ orderBy: { businessDate: "desc" }, take: limite, select: { businessDate: true, status: true } });
  return lista.map((s) => ({ data: s.businessDate.toISOString().slice(0, 10), status: s.status }));
}

/**
 * Quanto cada motoboy fez em UM dia (inclusive dia já encerrado e caixa fechado): o que o sistema calculou, o que o motoboy
 * informou, o ajuste da Administração (se houver) e o total que vale. Mesma conta do relatório e dos pagamentos.
 */
export async function valoresDoDia(tx: Tx, data: Date) {
  const shift = await tx.deliveryShift.findUnique({ where: { businessDate: data }, select: { id: true, status: true } });
  if (!shift) throw new RegraDeliveryError("SEM_EXPEDIENTE", "Não há expediente nesse dia.");
  const rel = await relatorioTodosMotoboys(tx, { de: data, ate: data, comPagamentos: false });
  const fechamentos = await tx.motoboyClosing.findMany({ where: { shiftId: shift.id, status: "ATIVO" } });
  const porMotoboy = new Map(fechamentos.map((f) => [f.motoboyId, f]));
  const motoboys = rel.relatorios.map((r) => {
    const d = r.dias[0];
    const f = porMotoboy.get(r.motoboy.id) ?? null;
    return {
      motoboyId: r.motoboy.id, nome: r.motoboy.nome, entregas: r.totais.entregas,
      calculadoCents: d.totalBaseCents, totalCents: d.totalDiaCents,
      ajuste: d.ajusteAdm ? { totalCents: d.ajusteAdm.finalCents, motivo: d.ajusteAdm.motivo } : null,
      fechado: !!f, informadoCents: f?.reportedCents ?? null,
      divergencia: f && f.divergenceCents !== 0 ? { status: f.divergenceStatus, closingId: f.id, calculadoCents: f.calculatedCents, informadoCents: f.reportedCents, justificativa: f.divergenceReason } : null,
    };
  });
  return { data: data.toISOString().slice(0, 10), status: shift.status, motoboys, totalCents: motoboys.reduce((a, m) => a + m.totalCents, 0) };
}
