import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { HUMOR_CLIENTE, RESOLUCAO_RECLAMACAO, TIPOS_RECLAMACAO } from "@/lib/delivery-labels";

type Tx = PrismaClient | Prisma.TransactionClient;

async function expedienteAberto(tx: Tx, shiftId: string) {
  const s = await tx.deliveryShift.findUnique({ where: { id: shiftId } });
  if (!s) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  if (s.status !== "ABERTO") throw new RegraDeliveryError("EXPEDIENTE_FECHADO", "Esse dia já foi encerrado.");
}

/**
 * Registra uma reclamação do dia. O PRINT da conversa com o cliente é obrigatório (e sai no relatório do dia).
 * A resposta (solucionado? cliente ficou tranquilo?) é dada no fim do dia, em responderReclamacao.
 */
export async function registrarReclamacao(
  tx: Tx,
  p: { userId: string; shiftId: string; type: string; description: string; customerName?: string | null; orderNumber?: string | null; evidenceId: string | null | undefined }
) {
  await expedienteAberto(tx, p.shiftId);
  if (!(p.type in TIPOS_RECLAMACAO)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha o tipo da reclamação.");
  if (p.description.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Descreva a reclamação (o que o cliente disse).");
  if (!p.evidenceId) throw new RegraDeliveryError("FOTO_OBRIGATORIA", "O print da conversa com o cliente é obrigatório.");
  const f = await tx.evidence.findUnique({ where: { id: p.evidenceId }, select: { kind: true, uploadedById: true, complaint: { select: { id: true } } } });
  if (!f || f.kind !== "RECLAMACAO" || f.uploadedById !== p.userId || f.complaint) throw new RegraDeliveryError("FOTO_INVALIDA", "Print inválido. Envie de novo.");

  const c = await tx.complaint.create({
    data: {
      shiftId: p.shiftId, type: p.type as keyof typeof TIPOS_RECLAMACAO, description: p.description.trim(), customerName: p.customerName?.trim() || null,
      orderNumber: p.orderNumber?.trim() || null, evidenceId: p.evidenceId, createdById: p.userId,
    },
  });
  await logAudit(tx, { actorId: p.userId, action: "COMPLAINT_CREATED", targetType: "Complaint", targetId: c.id, metadata: { type: p.type } });
  return c;
}

/**
 * Resposta do fim do dia: foi solucionado? o cliente ficou tranquilo ou chateado? As duas respostas são obrigatórias;
 * se não foi solucionado ou o cliente ficou chateado, explique (observação). Pode ser corrigida enquanto o dia está aberto.
 */
export async function responderReclamacao(
  tx: Tx,
  p: { userId: string; id: string; resolution: string; customerMood: string; note?: string | null }
) {
  const c = await tx.complaint.findUnique({ where: { id: p.id } });
  if (!c) throw new RegraDeliveryError("NAO_ENCONTRADO", "Reclamação não encontrada.");
  if (c.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Essa reclamação foi cancelada.");
  await expedienteAberto(tx, c.shiftId);
  if (!(p.resolution in RESOLUCAO_RECLAMACAO)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Diga se foi solucionado ou não.");
  if (!(p.customerMood in HUMOR_CLIENTE)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Diga se o cliente ficou tranquilo ou chateado.");
  const nota = p.note?.trim() ?? "";
  if ((p.resolution === "NAO_SOLUCIONADO" || p.customerMood === "CHATEADO") && nota.length < 5) {
    throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique o que aconteceu (não solucionado ou cliente chateado).");
  }
  const up = await tx.complaint.update({
    where: { id: c.id },
    data: { resolution: p.resolution as "SOLUCIONADO" | "NAO_SOLUCIONADO", customerMood: p.customerMood as "TRANQUILO" | "CHATEADO", resolutionNote: nota || null, resolvedAt: new Date(), resolvedById: p.userId },
  });
  await logAudit(tx, { actorId: p.userId, action: "COMPLAINT_ANSWERED", targetType: "Complaint", targetId: c.id, metadata: { resolution: p.resolution, customerMood: p.customerMood } });
  return up;
}

/** Nunca apaga. */
export async function cancelarReclamacao(tx: Tx, p: { userId: string; id: string; reason: string }) {
  const c = await tx.complaint.findUnique({ where: { id: p.id } });
  if (!c) throw new RegraDeliveryError("NAO_ENCONTRADO", "Reclamação não encontrada.");
  if (c.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Essa reclamação já está cancelada.");
  if (p.reason.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique o motivo do cancelamento.");
  const up = await tx.complaint.update({ where: { id: c.id }, data: { status: "CANCELADO", cancelReason: p.reason.trim(), cancelledAt: new Date(), cancelledById: p.userId } });
  await logAudit(tx, { actorId: p.userId, action: "COMPLAINT_CANCELLED", targetType: "Complaint", targetId: c.id, metadata: { reason: p.reason.trim() } });
  return up;
}

export type ReclamacaoLinha = {
  id: string; hora: Date; tipo: string; descricao: string; cliente: string | null; pedido: string | null; evidenceId: string;
  resolucao: string | null; humor: string | null; observacao: string | null; respondida: boolean;
};

const linha = (c: { id: string; createdAt: Date; type: string; description: string; customerName: string | null; orderNumber: string | null; evidenceId: string; resolution: string | null; customerMood: string | null; resolutionNote: string | null }): ReclamacaoLinha => ({
  id: c.id, hora: c.createdAt, tipo: c.type, descricao: c.description, cliente: c.customerName, pedido: c.orderNumber, evidenceId: c.evidenceId,
  resolucao: c.resolution, humor: c.customerMood, observacao: c.resolutionNote, respondida: !!c.resolution && !!c.customerMood,
});

export async function reclamacoesDoExpediente(tx: Tx, shiftId: string, incluirCanceladas = false) {
  const lista = await tx.complaint.findMany({ where: { shiftId, ...(incluirCanceladas ? {} : { status: "ATIVO" as const }) }, orderBy: { createdAt: "asc" } });
  return lista.map((c) => ({ ...linha(c), status: c.status, cancelReason: c.cancelReason }));
}

/** Reclamações ativas de um período (relatório de análise). */
export async function reclamacoesDoPeriodo(tx: Tx, de: Date, ate: Date) {
  const lista = await tx.complaint.findMany({ where: { status: "ATIVO", shift: { businessDate: { gte: de, lte: ate } } }, include: { shift: { select: { businessDate: true } } }, orderBy: { createdAt: "asc" } });
  return lista.map((c) => ({ ...linha(c), data: c.shift.businessDate.toISOString().slice(0, 10) }));
}
