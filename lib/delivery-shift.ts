import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { ultimoSaldoFechado } from "@/lib/delivery-caixa";
import { RegraDeliveryError } from "@/lib/delivery-errors";

type Tx = PrismaClient | Prisma.TransactionClient;

export { RegraDeliveryError };

/**
 * Abre o expediente do dia. Regras (validadas aqui, no servidor — a tela só ajuda):
 *  - 1 expediente por dia;
 *  - foto do dinheiro do caixa é OBRIGATÓRIA: precisa existir, ser do tipo
 *    certo, ter sido enviada por quem está abrindo e não estar em uso;
 *  - valor inicial informado na mão, em centavos, >= 0;
 *  - só motoboy ativo entra.
 */
export async function abrirExpediente(
  tx: Tx,
  params: {
    userId: string;
    /** nome de quem está abrindo o caixa (digitado; o login pode ser compartilhado) */
    openedByName?: string | null;
    businessDate: Date;
    openingCashCents: number;
    evidenceId: string | null | undefined;
    motoboyIds: string[];
    notes?: string | null;
    /** Obrigatória quando o valor da abertura difere do último saldo contado no fechamento anterior. */
    divergenceNote?: string | null;
  }
) {
  if (!Number.isInteger(params.openingCashCents) || params.openingCashCents < 0) {
    throw new RegraDeliveryError("VALOR_INVALIDO", "Informe o valor inicial do caixa em dinheiro.");
  }
  if (!params.evidenceId) {
    throw new RegraDeliveryError("FOTO_OBRIGATORIA", "A foto do dinheiro do caixa é obrigatória.");
  }

  const jaExiste = await tx.deliveryShift.findUnique({ where: { businessDate: params.businessDate } });
  if (jaExiste) throw new RegraDeliveryError("EXPEDIENTE_JA_ABERTO", "O expediente de hoje já foi aberto.");

  const foto = await tx.evidence.findUnique({
    where: { id: params.evidenceId },
    select: { id: true, kind: true, uploadedById: true, openingShift: { select: { id: true } } },
  });
  if (!foto || foto.kind !== "CAIXA_ABERTURA" || foto.uploadedById !== params.userId || foto.openingShift) {
    throw new RegraDeliveryError("FOTO_INVALIDA", "Foto do caixa inválida. Envie a foto de novo.");
  }

  const ids = Array.from(new Set(params.motoboyIds));
  if (ids.length > 0) {
    const ativos = await tx.motoboy.count({ where: { id: { in: ids }, active: true } });
    if (ativos !== ids.length) {
      throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Há motoboy inativo ou inexistente na seleção.");
    }
  }

  // Se houve fechamento de caixa antes, o esperado na abertura é o que foi contado nele.
  const anterior = await ultimoSaldoFechado(tx, params.businessDate);
  const expectedOpening = anterior?.countedCents ?? null;
  const justificativa = params.divergenceNote?.trim() || null;
  if (expectedOpening !== null && expectedOpening !== params.openingCashCents && (!justificativa || justificativa.length < 5)) {
    throw new RegraDeliveryError("JUSTIFICATIVA_OBRIGATORIA", "O valor da abertura é diferente do último fechamento. Informe o motivo.");
  }

  const shift = await tx.deliveryShift.create({
    data: {
      expectedOpeningCents: expectedOpening,
      openingDivergenceNote: expectedOpening !== null && expectedOpening !== params.openingCashCents ? justificativa : null,
      businessDate: params.businessDate,
      openedById: params.userId,
      openedByName: params.openedByName?.trim() || null,
      openingCashCents: params.openingCashCents,
      openingEvidenceId: params.evidenceId,
      openingNotes: params.notes?.trim() || null,
      motoboys: { create: ids.map((motoboyId) => ({ motoboyId, addedById: params.userId })) },
    },
  });

  await logAudit(tx, {
    actorId: params.userId,
    action: "DELIVERY_SHIFT_OPENED",
    targetType: "DeliveryShift",
    targetId: shift.id,
    metadata: { openingCashCents: params.openingCashCents, motoboys: ids.length, evidenceId: params.evidenceId },
  });
  return shift;
}

/** Motoboy que entra depois da abertura (ou que recebeu entrega sem ter sido marcado). */
export async function adicionarMotoboyAoExpediente(
  tx: Tx,
  params: { userId: string; shiftId: string; motoboyId: string }
) {
  const shift = await tx.deliveryShift.findUnique({ where: { id: params.shiftId } });
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  if (shift.status !== "ABERTO") throw new RegraDeliveryError("EXPEDIENTE_FECHADO", "Esse expediente não está aberto.");

  const motoboy = await tx.motoboy.findUnique({ where: { id: params.motoboyId } });
  if (!motoboy || !motoboy.active) throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Motoboy inativo ou inexistente.");

  const ja = await tx.deliveryShiftMotoboy.findUnique({
    where: { shiftId_motoboyId: { shiftId: params.shiftId, motoboyId: params.motoboyId } },
  });
  if (ja) throw new RegraDeliveryError("MOTOBOY_JA_NO_EXPEDIENTE", "Esse motoboy já está no expediente.");

  const vinculo = await tx.deliveryShiftMotoboy.create({
    data: { shiftId: params.shiftId, motoboyId: params.motoboyId, addedById: params.userId, addedLate: true },
  });
  await logAudit(tx, {
    actorId: params.userId,
    action: "DELIVERY_SHIFT_MOTOBOY_ADDED",
    targetType: "DeliveryShift",
    targetId: params.shiftId,
    metadata: { motoboyId: params.motoboyId },
  });
  return vinculo;
}
