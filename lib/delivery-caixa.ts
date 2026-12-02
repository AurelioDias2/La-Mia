import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { recalcularPendencia } from "@/lib/delivery-pendencias";
import { CATEGORIAS_AUTOMATICAS, CATEGORIAS_ENTRADA, CATEGORIAS_SAIDA, SAIDA_COMUM } from "@/lib/delivery-labels";

type Tx = PrismaClient | Prisma.TransactionClient;

/** Saldo esperado = abertura + entradas − saídas (só movimentos ATIVOS; estornados ficam guardados mas não contam). */
export async function saldoDoCaixa(tx: Tx, shiftId: string) {
  const shift = await tx.deliveryShift.findUnique({ where: { id: shiftId } });
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  const movs = await tx.cashMovement.findMany({ where: { shiftId, status: "ATIVO" }, select: { kind: true, amountCents: true } });
  const entradas = movs.filter((m) => m.kind === "ENTRADA").reduce((a, m) => a + m.amountCents, 0);
  const saidas = movs.filter((m) => m.kind === "SAIDA").reduce((a, m) => a + m.amountCents, 0);
  return {
    aberturaCents: shift.openingCashCents,
    entradasCents: entradas,
    saidasCents: saidas,
    esperadoCents: shift.openingCashCents + entradas - saidas,
  };
}

export async function fechamentoAtivo(tx: Tx, shiftId: string) {
  return tx.cashClosing.findFirst({ where: { shiftId, reopenedAt: null } });
}

/** Saldo contado no último fechamento de caixa ativo ANTES da data — é o que deveria estar no caixa na abertura. */
export async function ultimoSaldoFechado(tx: Tx, antesDe: Date) {
  const c = await tx.cashClosing.findFirst({
    where: { reopenedAt: null, shift: { businessDate: { lt: antesDe } } },
    orderBy: { shift: { businessDate: "desc" } },
    include: { shift: { select: { businessDate: true } } },
  });
  return c ? { countedCents: c.countedCents, data: c.shift.businessDate } : null;
}

async function expedienteAbertoParaCaixa(tx: Tx, shiftId: string) {
  const shift = await tx.deliveryShift.findUnique({ where: { id: shiftId } });
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  if (shift.status !== "ABERTO") throw new RegraDeliveryError("EXPEDIENTE_FECHADO", "Esse expediente não está aberto.");
  if (await fechamentoAtivo(tx, shiftId)) {
    throw new RegraDeliveryError("CAIXA_FECHADO", "O caixa já foi fechado. Só a Administração pode reabrir.");
  }
  return shift;
}

async function conferirFoto(tx: Tx, evidenceId: string | null | undefined, kind: string, userId: string) {
  if (!evidenceId) throw new RegraDeliveryError("FOTO_OBRIGATORIA", "A foto ou comprovante é obrigatório.");
  const f = await tx.evidence.findUnique({
    where: { id: evidenceId },
    select: { kind: true, uploadedById: true, cashMovement: { select: { id: true } }, cashClosing: { select: { id: true } } },
  });
  if (!f || f.kind !== kind || f.uploadedById !== userId || f.cashMovement || f.cashClosing) {
    throw new RegraDeliveryError("FOTO_INVALIDA", "Foto inválida. Envie de novo.");
  }
}

export async function registrarMovimento(
  tx: Tx,
  p: {
    userId: string;
    shiftId: string;
    kind: "ENTRADA" | "SAIDA";
    category: string;
    amountCents: number;
    party: string;
    reason: string;
    motoboyId?: string | null;
    orderRef?: string | null;
    evidenceId?: string | null;
    /** Dinheiro que quita (parte de) uma pendência em aberto de motoboy. */
    pendencyId?: string | null;
    /** Só o próprio sistema (pagamento a motoboy, dinheiro entregue no fechamento) lança essas categorias. */
    automatico?: boolean;
  }
) {
  await expedienteAbertoParaCaixa(tx, p.shiftId);

  const categorias = p.kind === "ENTRADA" ? CATEGORIAS_ENTRADA : CATEGORIAS_SAIDA;
  if (!(p.category in categorias)) throw new RegraDeliveryError("CATEGORIA_INVALIDA", "Categoria inválida pra esse tipo de movimento.");
  if (!p.automatico && (CATEGORIAS_AUTOMATICAS as readonly string[]).includes(p.category)) {
    throw new RegraDeliveryError("CATEGORIA_AUTOMATICA", "Pagamento e adiantamento de motoboy são feitos na tela Pagamentos (a saída do caixa é lançada sozinha).");
  }
  if (!Number.isInteger(p.amountCents) || p.amountCents <= 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Informe um valor maior que zero.");

  const party = p.party.trim();
  const reason = p.reason.trim();
  if (!party) {
    throw new RegraDeliveryError("DADOS_INCOMPLETOS", p.kind === "SAIDA" ? "Informe quem recebeu o dinheiro." : "Informe a origem do dinheiro.");
  }
  if (reason.length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Descreva o motivo (não pode retirar ou lançar sem justificativa).");
  // Saída que não é troco é exceção: a justificativa por escrito precisa ser mais completa.
  if (p.kind === "SAIDA" && p.category !== SAIDA_COMUM && !p.automatico && reason.length < 15) {
    throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Saída que não é troco é exceção: explique por escrito o motivo com mais detalhes (mínimo de 15 letras).");
  }
  if (p.category === "DINHEIRO_MOTOBOY" && !p.motoboyId) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha o motoboy que entregou o dinheiro.");

  if (p.motoboyId) {
    const m = await tx.motoboy.findUnique({ where: { id: p.motoboyId } });
    if (!m) throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Motoboy inexistente.");
  }
  await conferirFoto(tx, p.evidenceId, "CAIXA_MOVIMENTO", p.userId);

  const mov = await tx.cashMovement.create({
    data: {
      shiftId: p.shiftId, kind: p.kind, category: p.category as any, amountCents: p.amountCents, party, reason,
      motoboyId: p.motoboyId || null, orderRef: p.orderRef?.trim() || null, evidenceId: p.evidenceId!, createdById: p.userId, pendencyId: p.pendencyId || null,
    },
  });
  await logAudit(tx, {
    actorId: p.userId, action: "CASH_MOVEMENT_CREATED", targetType: "CashMovement", targetId: mov.id,
    metadata: { kind: p.kind, category: p.category, amountCents: p.amountCents },
  });
  return mov;
}

/** Corrige lançamento errado SEM apagar: o original fica guardado, marcado como estornado, com motivo e responsável. */
export async function estornarMovimento(tx: Tx, p: { userId: string; movementId: string; reason: string }) {
  const mov = await tx.cashMovement.findUnique({ where: { id: p.movementId } });
  if (!mov) throw new RegraDeliveryError("NAO_ENCONTRADO", "Lançamento não encontrado.");
  if (mov.status !== "ATIVO") throw new RegraDeliveryError("JA_ESTORNADO", "Esse lançamento já foi estornado.");
  if (p.reason.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique o motivo do estorno.");
  await expedienteAbertoParaCaixa(tx, mov.shiftId);

  const up = await tx.cashMovement.update({
    where: { id: mov.id },
    data: { status: "ESTORNADO", reversedAt: new Date(), reversedById: p.userId, reversalReason: p.reason.trim() },
  });
  await logAudit(tx, {
    actorId: p.userId, action: "CASH_MOVEMENT_REVERSED", targetType: "CashMovement", targetId: mov.id,
    metadata: { reason: p.reason.trim(), amountCents: mov.amountCents, kind: mov.kind },
  });
  // Dinheiro de pendência estornado: a dívida do motoboy volta a ficar em aberto.
  if (mov.pendencyId) await recalcularPendencia(tx, mov.pendencyId);
  return up;
}

export async function fecharCaixa(
  tx: Tx,
  p: { userId: string; shiftId: string; countedCents: number; evidenceId?: string | null; divergenceReason?: string | null; notes?: string | null }
) {
  await expedienteAbertoParaCaixa(tx, p.shiftId);
  if (!Number.isInteger(p.countedCents) || p.countedCents < 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Informe o dinheiro contado no caixa.");
  await conferirFoto(tx, p.evidenceId, "CAIXA_FECHAMENTO", p.userId);

  const { esperadoCents } = await saldoDoCaixa(tx, p.shiftId);
  const divergencia = p.countedCents - esperadoCents;
  const motivo = p.divergenceReason?.trim() || null;
  // Divergência exige justificativa — e a justificativa NÃO zera a divergência: o valor fica gravado.
  if (divergencia !== 0 && (!motivo || motivo.length < 5)) {
    throw new RegraDeliveryError("JUSTIFICATIVA_OBRIGATORIA", "Há divergência no caixa. Informe o motivo.");
  }

  const c = await tx.cashClosing.create({
    data: {
      shiftId: p.shiftId, countedCents: p.countedCents, expectedCents: esperadoCents, divergenceCents: divergencia,
      divergenceReason: motivo, notes: p.notes?.trim() || null, evidenceId: p.evidenceId!, closedById: p.userId,
    },
  });
  await logAudit(tx, {
    actorId: p.userId, action: "CASH_CLOSED", targetType: "DeliveryShift", targetId: p.shiftId,
    metadata: { countedCents: p.countedCents, expectedCents: esperadoCents, divergenceCents: divergencia },
  });
  return c;
}

/** Só a Administração (a rota exige). O fechamento antigo continua no histórico. */
export async function reabrirCaixa(tx: Tx, p: { userId: string; shiftId: string; reason: string }) {
  if (p.reason.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe o motivo da reabertura.");
  const c = await fechamentoAtivo(tx, p.shiftId);
  if (!c) throw new RegraDeliveryError("CAIXA_NAO_FECHADO", "O caixa desse expediente não está fechado.");
  const up = await tx.cashClosing.update({
    where: { id: c.id },
    data: { reopenedAt: new Date(), reopenedById: p.userId, reopenReason: p.reason.trim() },
  });
  await logAudit(tx, {
    actorId: p.userId, action: "CASH_REOPENED", targetType: "DeliveryShift", targetId: p.shiftId,
    metadata: { reason: p.reason.trim(), previousDivergenceCents: c.divergenceCents },
  });
  return up;
}
