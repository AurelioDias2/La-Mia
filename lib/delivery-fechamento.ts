import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { registrarMovimento, estornarMovimento, saldoDoCaixa, fechamentoAtivo } from "@/lib/delivery-caixa";
import { ehSaidaExcepcional } from "@/lib/delivery-labels";

type Tx = PrismaClient | Prisma.TransactionClient;

const naoNegativo = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;

/** Foto precisa existir, ser do tipo certo, do mesmo usuário e ainda não ter sido usada em nada. */
async function conferirFoto(tx: Tx, evidenceId: string | null | undefined, kind: string, userId: string, msg: string) {
  if (!evidenceId) throw new RegraDeliveryError("FOTO_OBRIGATORIA", msg);
  const f = await tx.evidence.findUnique({
    where: { id: evidenceId },
    select: { kind: true, uploadedById: true, closingSiteReport: { select: { id: true } }, closingCardReport: { select: { id: true } }, cashMovement: { select: { id: true } }, motoboyPayment: { select: { id: true } } },
  });
  if (!f || f.kind !== kind || f.uploadedById !== userId || f.closingSiteReport || f.closingCardReport || f.cashMovement || f.motoboyPayment) {
    throw new RegraDeliveryError("FOTO_INVALIDA", "Foto inválida. Envie de novo.");
  }
}

export type CalculoMotoboy = {
  ifoodCount: number;
  ifoodFeesCents: number;
  manualCount: number;
  manualFeesCents: number;
  reentregaCents: number;
  retornoCents: number;
  extrasCents: number;
  /** Pedidos desse motoboy no dia que ainda esperam conferência da Administração. */
  pendenciasQtd: number;
};

/**
 * O que o sistema já sabe do motoboy no expediente. Só conta o que está ATIVO e NUNCA conta duas vezes:
 * entrega marcada como "já está no relatório do site próprio" fica de fora (ela entra pelo relatório do site).
 * O valor dos cookies nunca entra aqui — só taxas de entrega, reentrega, retorno e extras.
 */
export async function calcularMotoboyDoExpediente(tx: Tx, shiftId: string, motoboyId: string): Promise<CalculoMotoboy> {
  const where = { shiftId, motoboyId, status: "ATIVO" as const };
  const [pedidos, incidentes, retornos, extras] = await Promise.all([
    tx.deliveryOrder.findMany({ where, select: { source: true, internalFeeCents: true, alreadyInOwnSite: true, reviewStatus: true } }),
    tx.wrongOrderIncident.findMany({ where: { shiftId, status: "ATIVO", OR: [{ motoboyId }, { returnMotoboyId: motoboyId }] } }),
    tx.motoboyReturn.findMany({ where }),
    tx.extraFee.findMany({ where }),
  ]);

  let ifoodCount = 0, ifoodFeesCents = 0, manualCount = 0, manualFeesCents = 0, pendenciasQtd = 0;
  for (const o of pedidos) {
    if (o.reviewStatus === "PENDENTE") pendenciasQtd++;
    if (o.alreadyInOwnSite) continue;
    if (o.source === "IFOOD") { ifoodCount++; ifoodFeesCents += o.internalFeeCents ?? 0; }
    else { manualCount++; manualFeesCents += o.internalFeeCents ?? 0; }
  }
  // Mesma regra da Análise: a reentrega é de quem fez; a taxa de retorno é de quem voltou com o pedido.
  let reentregaCents = 0, retornoCents = 0;
  for (const i of incidentes) {
    if (i.motoboyId === motoboyId) reentregaCents += i.reentregaFeeCents;
    if (i.returnFeeCents > 0 && (i.returnMotoboyId ?? i.motoboyId) === motoboyId) retornoCents += i.returnFeeCents;
  }
  for (const r of retornos) retornoCents += r.amountCents;
  const extrasCents = extras.reduce((a, e) => a + e.registeredCents, 0);

  return { ifoodCount, ifoodFeesCents, manualCount, manualFeesCents, reentregaCents, retornoCents, extrasCents, pendenciasQtd };
}

export const totalCalculado = (c: CalculoMotoboy, siteFeesCents: number) =>
  siteFeesCents + c.ifoodFeesCents + c.manualFeesCents + c.reentregaCents + c.retornoCents + c.extrasCents;

/**
 * Fechamento individual do motoboy no expediente.
 *  - relatório do site próprio: quantidade + valor digitados, com a FOTO do relatório (obrigatória se houver entregas do site);
 *  - iFood, manuais e ocorrências vêm do sistema e ficam congelados;
 *  - o motoboy informa quanto diz ter a receber; qualquer diferença exige justificativa e NUNCA é apagada;
 *  - dinheiro entregue pelo motoboy entra no caixa sozinho (ENTRADA "Dinheiro entregue por motoboy"), com a foto do dinheiro.
 */
export async function fecharMotoboy(
  tx: Tx,
  p: {
    userId: string;
    shiftId: string;
    motoboyId: string;
    siteCount: number;
    siteFeesCents: number;
    siteReportEvidenceId?: string | null;
    /** Extrato da maquininha: quanto o motoboy passou no cartão (digitado do extrato) + foto do extrato. */
    cardTotalCents?: number;
    cardReportEvidenceId?: string | null;
    reportedCents: number;
    divergenceReason?: string | null;
    cashHandedCents?: number;
    cashEvidenceId?: string | null;
    notes?: string | null;
  }
) {
  const shift = await tx.deliveryShift.findUnique({ where: { id: p.shiftId } });
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  if (shift.status !== "ABERTO") throw new RegraDeliveryError("EXPEDIENTE_FECHADO", "Esse expediente não está aberto.");
  if (await fechamentoAtivo(tx, p.shiftId)) throw new RegraDeliveryError("CAIXA_FECHADO", "O caixa já foi fechado. Só a Administração pode reabrir.");

  const motoboy = await tx.motoboy.findUnique({ where: { id: p.motoboyId } });
  if (!motoboy) throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Motoboy inexistente.");
  const noExpediente = await tx.deliveryShiftMotoboy.findUnique({ where: { shiftId_motoboyId: { shiftId: p.shiftId, motoboyId: p.motoboyId } } });
  if (!noExpediente) throw new RegraDeliveryError("MOTOBOY_FORA_DO_EXPEDIENTE", "Esse motoboy não está no expediente de hoje.");
  if (await tx.motoboyClosing.findFirst({ where: { shiftId: p.shiftId, motoboyId: p.motoboyId, status: "ATIVO" } })) {
    throw new RegraDeliveryError("FECHAMENTO_JA_FEITO", "Esse motoboy já foi fechado hoje. Se foi um engano, a Administração anula e refaz.");
  }

  if (!naoNegativo(p.siteCount) || !naoNegativo(p.siteFeesCents) || !naoNegativo(p.reportedCents) || !naoNegativo(p.cashHandedCents ?? 0) || !naoNegativo(p.cardTotalCents ?? 0)) {
    throw new RegraDeliveryError("VALOR_INVALIDO", "Os valores e quantidades não podem ser negativos.");
  }
  if (p.siteCount === 0 && p.siteFeesCents > 0) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe quantas entregas do site próprio o relatório mostra.");
  if (p.siteCount > 0 && p.siteFeesCents === 0) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe o valor das entregas do site próprio.");
  const temSite = p.siteCount > 0;
  if (temSite) await conferirFoto(tx, p.siteReportEvidenceId, "RELATORIO_SITE", p.userId, "A foto do relatório do site próprio é obrigatória.");

  const cartao = p.cardTotalCents ?? 0;
  if (cartao > 0) await conferirFoto(tx, p.cardReportEvidenceId, "EXTRATO_MAQUININHA", p.userId, "A foto do extrato da maquininha é obrigatória.");

  const calc = await calcularMotoboyDoExpediente(tx, p.shiftId, p.motoboyId);
  const calculatedCents = totalCalculado(calc, p.siteFeesCents);
  const divergenceCents = p.reportedCents - calculatedCents;
  const motivo = p.divergenceReason?.trim() ?? "";
  if (divergenceCents !== 0 && motivo.length < 5) {
    throw new RegraDeliveryError(
      "DIVERGENCIA_SEM_JUSTIFICATIVA",
      divergenceCents > 0
        ? "O motoboy diz ter mais a receber do que o sistema calculou. Explique a diferença."
        : "O motoboy diz ter menos a receber do que o sistema calculou. Explique a diferença."
    );
  }

  const cash = p.cashHandedCents ?? 0;
  let cashMovementId: string | null = null;
  if (cash > 0) {
    const nome = motoboy.nickname || motoboy.fullName;
    const mov = await registrarMovimento(tx, {
      userId: p.userId, shiftId: p.shiftId, kind: "ENTRADA", category: "DINHEIRO_MOTOBOY", amountCents: cash,
      party: nome, reason: `Dinheiro entregue por ${nome} no fechamento do dia`, motoboyId: p.motoboyId, evidenceId: p.cashEvidenceId,
    });
    cashMovementId = mov.id;
  }

  const fechamento = await tx.motoboyClosing.create({
    data: {
      shiftId: p.shiftId, motoboyId: p.motoboyId,
      siteCount: p.siteCount, siteFeesCents: p.siteFeesCents, siteReportEvidenceId: temSite ? p.siteReportEvidenceId! : null,
      cardTotalCents: cartao, cardReportEvidenceId: cartao > 0 ? p.cardReportEvidenceId! : null,
      ifoodCount: calc.ifoodCount, ifoodFeesCents: calc.ifoodFeesCents, manualCount: calc.manualCount, manualFeesCents: calc.manualFeesCents,
      reentregaCents: calc.reentregaCents, retornoCents: calc.retornoCents, extrasCents: calc.extrasCents,
      calculatedCents, reportedCents: p.reportedCents, divergenceCents, divergenceReason: motivo || null,
      cashHandedCents: cash, cashMovementId, notes: p.notes?.trim() || null, createdById: p.userId,
    },
  });
  await logAudit(tx, {
    actorId: p.userId, action: "MOTOBOY_CLOSING_CREATED", targetType: "MotoboyClosing", targetId: fechamento.id,
    metadata: { motoboyId: p.motoboyId, calculatedCents, reportedCents: p.reportedCents, divergenceCents, cashHandedCents: cash },
  });
  return fechamento;
}

/** Só a Administração. Não apaga: marca como anulado com motivo; o dinheiro entregue (se houve) é estornado no caixa. */
export async function anularFechamento(tx: Tx, p: { userId: string; closingId: string; reason: string }) {
  const c = await tx.motoboyClosing.findUnique({ where: { id: p.closingId } });
  if (!c) throw new RegraDeliveryError("NAO_ENCONTRADO", "Fechamento não encontrado.");
  if (c.status !== "ATIVO") throw new RegraDeliveryError("JA_ANULADO", "Esse fechamento já foi anulado.");
  if (p.reason.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique o motivo.");
  if (c.cashMovementId) {
    await estornarMovimento(tx, { userId: p.userId, movementId: c.cashMovementId, reason: `Fechamento anulado: ${p.reason.trim()}` });
  }
  const up = await tx.motoboyClosing.update({
    where: { id: c.id },
    data: { status: "ANULADO", annulledAt: new Date(), annulledById: p.userId, annulReason: p.reason.trim() },
  });
  await logAudit(tx, { actorId: p.userId, action: "MOTOBOY_CLOSING_ANNULLED", targetType: "MotoboyClosing", targetId: c.id, metadata: { reason: p.reason.trim() } });
  return up;
}

/**
 * Fechamento GERAL do expediente: quem já fechou, quem falta, totais, caixa e o que ainda está pendente.
 * É só leitura — não fecha nada sozinho.
 */
export async function resumoGeral(tx: Tx, shiftId: string) {
  const shift = await tx.deliveryShift.findUnique({
    where: { id: shiftId },
    include: { motoboys: { include: { motoboy: { select: { id: true, fullName: true, nickname: true } } } } },
  });
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");

  const [fechamentos, caixa, fechamentoCaixa, movs, pedidosPend, ocorrPend] = await Promise.all([
    tx.motoboyClosing.findMany({ where: { shiftId, status: "ATIVO" } }),
    saldoDoCaixa(tx, shiftId),
    fechamentoAtivo(tx, shiftId),
    tx.cashMovement.findMany({ where: { shiftId, status: "ATIVO", kind: "SAIDA" }, select: { id: true, category: true, kind: true, amountCents: true, reason: true } }),
    tx.deliveryOrder.count({ where: { shiftId, status: "ATIVO", reviewStatus: "PENDENTE" } }),
    Promise.all([
      tx.wrongOrderIncident.count({ where: { shiftId, status: "ATIVO", reviewStatus: "PENDENTE" } }),
      tx.extraFee.count({ where: { shiftId, status: "ATIVO", reviewStatus: "PENDENTE" } }),
    ]),
  ]);

  const porMotoboy = new Map(fechamentos.map((f) => [f.motoboyId, f]));
  const motoboys = await Promise.all(
    shift.motoboys.map(async (sm) => {
      const f = porMotoboy.get(sm.motoboyId) ?? null;
      const calc = await calcularMotoboyDoExpediente(tx, shiftId, sm.motoboyId);
      return { motoboyId: sm.motoboyId, nome: sm.motoboy.nickname || sm.motoboy.fullName, calculo: calc, fechamento: f };
    })
  );
  motoboys.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  const excepcionais = movs.filter(ehSaidaExcepcional);
  return {
    shift: { id: shift.id, status: shift.status, businessDate: shift.businessDate },
    motoboys,
    faltamFechar: motoboys.filter((m) => !m.fechamento).map((m) => m.nome),
    totais: {
      calculadoCents: fechamentos.reduce((a, f) => a + f.calculatedCents, 0),
      informadoCents: fechamentos.reduce((a, f) => a + f.reportedCents, 0),
      divergenciaCents: fechamentos.reduce((a, f) => a + f.divergenceCents, 0),
      dinheiroEntregueCents: fechamentos.reduce((a, f) => a + f.cashHandedCents, 0),
      cartaoCents: fechamentos.reduce((a, f) => a + f.cardTotalCents, 0),
    },
    caixa: { ...caixa, fechado: !!fechamentoCaixa, divergenciaCents: fechamentoCaixa?.divergenceCents ?? null },
    saidasExcepcionais: { qtd: excepcionais.length, totalCents: excepcionais.reduce((a, m) => a + m.amountCents, 0) },
    pendencias: { pedidos: pedidosPend, ocorrencias: ocorrPend[0] + ocorrPend[1] },
  };
}
