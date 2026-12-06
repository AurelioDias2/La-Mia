import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { statusDaDivergencia } from "@/lib/delivery-divergencia-status";
import { recalcularPendencia, registrarPendenciasDoEncerramento, removerPendenciasAutomaticasDoDia, resolverPrestarConta } from "@/lib/delivery-pendencias";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { registrarMovimento, estornarMovimento, saldoDoCaixa, fechamentoAtivo, reabrirCaixa } from "@/lib/delivery-caixa";
import { ehSaidaExcepcional } from "@/lib/delivery-labels";
import { reclamacoesDoExpediente } from "@/lib/delivery-reclamacoes";
import { AJUDA_COMBUSTIVEL_CENTS, ajudaDoDia } from "@/lib/delivery-regras";
import { conferirRelatorioSite, type LeituraRelatorioSite } from "@/lib/relatorio-site-ia";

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
  /** Ajuda de combustível do dia (já considerando só a atividade lançada; o site próprio é somado no fechamento). */
  ajudaCombustivelCents: number;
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
  const trabalhou = pedidos.length + incidentes.length + retornos.length + extras.length > 0;

  return { ifoodCount, ifoodFeesCents, manualCount, manualFeesCents, reentregaCents, retornoCents, extrasCents, ajudaCombustivelCents: ajudaDoDia(trabalhou), pendenciasQtd };
}

/** Total do motoboy no dia. `ajudaCents`: ajuda de combustível já definida (a do fechamento congelado); omitido = a da atividade. */
export const totalCalculado = (c: CalculoMotoboy, siteFeesCents: number, ajudaCents: number = c.ajudaCombustivelCents) =>
  siteFeesCents + c.ifoodFeesCents + c.manualFeesCents + c.reentregaCents + c.retornoCents + c.extrasCents + ajudaCents;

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
    /** Marcar explicitamente quando o motoboy NÃO fez entregas do site próprio (senão o relatório com foto é obrigatório). */
    semEntregasSite?: boolean;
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
  if (p.siteCount === 0 && !p.semEntregasSite) {
    throw new RegraDeliveryError("SITE_PROPRIO_OBRIGATORIO", "Informe quantas entregas o motoboy fez no site próprio (com a foto do relatório) — ou marque que ele não fez nenhuma.");
  }
  if (p.siteCount === 0 && p.siteFeesCents > 0) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe quantas entregas do site próprio o relatório mostra.");
  if (p.siteCount > 0 && p.siteFeesCents === 0) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe o valor das entregas do site próprio.");
  const temSite = p.siteCount > 0;
  if (temSite) await conferirFoto(tx, p.siteReportEvidenceId, "RELATORIO_SITE", p.userId, "A foto do relatório do site próprio é obrigatória.");

  const cartao = p.cardTotalCents ?? 0;
  if (cartao > 0) await conferirFoto(tx, p.cardReportEvidenceId, "EXTRATO_MAQUININHA", p.userId, "A foto do extrato da maquininha é obrigatória.");

  const calc = await calcularMotoboyDoExpediente(tx, p.shiftId, p.motoboyId);
  const fuelAidCents = ajudaDoDia(calc.ajudaCombustivelCents > 0, p.siteCount);
  const calculatedCents = totalCalculado(calc, p.siteFeesCents, fuelAidCents);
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
      reentregaCents: calc.reentregaCents, retornoCents: calc.retornoCents, extrasCents: calc.extrasCents, fuelAidCents,
      calculatedCents, reportedCents: p.reportedCents, divergenceCents, divergenceReason: motivo || null,
      divergenceStatus: divergenceCents !== 0 ? "PENDENTE" : "NENHUMA",
      cashHandedCents: cash, cashMovementId, notes: p.notes?.trim() || null, createdById: p.userId,
    },
  });
  await resolverPrestarConta(tx, { userId: p.userId, shiftId: p.shiftId, motoboyId: p.motoboyId });
  await logAudit(tx, {
    actorId: p.userId, action: "MOTOBOY_CLOSING_CREATED", targetType: "MotoboyClosing", targetId: fechamento.id,
    metadata: { motoboyId: p.motoboyId, calculatedCents, reportedCents: p.reportedCents, divergenceCents, cashHandedCents: cash },
  });
  return fechamento;
}

/**
 * Só a Administração: anexa (ou troca) o extrato da maquininha de um fechamento JÁ feito. Serve pro motoboy que foi pra casa
 * depois da última entrega e mandou a foto do extrato pelo WhatsApp. Vale mesmo com o dia encerrado; fica no histórico.
 */
export async function anexarExtratoMaquininha(tx: Tx, p: { userId: string; closingId: string; cardTotalCents: number; evidenceId: string }) {
  const c = await tx.motoboyClosing.findUnique({ where: { id: p.closingId } });
  if (!c) throw new RegraDeliveryError("NAO_ENCONTRADO", "Fechamento não encontrado.");
  if (c.status !== "ATIVO") throw new RegraDeliveryError("JA_ANULADO", "Esse fechamento foi anulado.");
  if (!Number.isInteger(p.cardTotalCents) || p.cardTotalCents <= 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Digite quanto o motoboy passou no cartão (o total do extrato).");
  await conferirFoto(tx, p.evidenceId, "EXTRATO_MAQUININHA", p.userId, "A foto do extrato da maquininha é obrigatória.");
  const up = await tx.motoboyClosing.update({ where: { id: c.id }, data: { cardTotalCents: p.cardTotalCents, cardReportEvidenceId: p.evidenceId } });
  await logAudit(tx, {
    actorId: p.userId, action: "MOTOBOY_CARD_REPORT_ATTACHED", targetType: "MotoboyClosing", targetId: c.id,
    metadata: { cardTotalCents: p.cardTotalCents, anteriorCents: c.cardTotalCents, fotoAnterior: c.cardReportEvidenceId },
  });
  return up;
}

/**
 * Corrige o valor do site próprio de um fechamento JÁ feito (a foto do relatório mostra outro valor). Só roda quando a Administração
 * aprova o pedido da equipe. Refaz o total calculado e a divergência; o valor antigo e o motivo ficam no histórico.
 */
export async function corrigirSiteDoFechamento(tx: Tx, p: { userId: string; closingId: string; siteFeesCents: number; siteCount?: number | null; reason: string }) {
  const c = await tx.motoboyClosing.findUnique({ where: { id: p.closingId } });
  if (!c) throw new RegraDeliveryError("NAO_ENCONTRADO", "Fechamento não encontrado.");
  if (c.status !== "ATIVO") throw new RegraDeliveryError("JA_ANULADO", "Esse fechamento foi anulado.");
  if (!Number.isInteger(p.siteFeesCents) || p.siteFeesCents < 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Valor do site inválido.");
  const count = p.siteCount ?? c.siteCount;
  if (!Number.isInteger(count) || count < 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Quantidade de entregas do site inválida.");
  if (p.siteFeesCents === c.siteFeesCents && count === c.siteCount) throw new RegraDeliveryError("SEM_MUDANCA", "Esse já é o valor do site lançado.");
  const calculatedCents = c.calculatedCents - c.siteFeesCents + p.siteFeesCents;
  const divergenceCents = c.reportedCents - calculatedCents;
  await tx.motoboyClosing.update({
    where: { id: c.id },
    data: {
      siteFeesCents: p.siteFeesCents, siteCount: count, calculatedCents, divergenceCents,
      divergenceStatus: statusDaDivergencia(c.divergenceStatus, c.divergenceCents, divergenceCents),
      divergenceReason: divergenceCents !== 0 && !(c.divergenceReason ?? "").trim() ? `Valor do site corrigido pela Administração (foto do relatório): ${p.reason.trim()}` : c.divergenceReason,
    },
  });
  await logAudit(tx, {
    actorId: p.userId, action: "MOTOBOY_CLOSING_SITE_CORRECTED", targetType: "MotoboyClosing", targetId: c.id,
    metadata: { antesCents: c.siteFeesCents, depoisCents: p.siteFeesCents, antesQtd: c.siteCount, depoisQtd: count, calculadoAntesCents: c.calculatedCents, calculadoDepoisCents: calculatedCents, motivo: p.reason.trim() },
  });
  return tx.motoboyClosing.findUniqueOrThrow({ where: { id: c.id } });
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
  // Foto do relatório do site: o que foi digitado × o que o sistema leu na foto (quando já foi lida).
  const evSite = await tx.evidence.findMany({ where: { id: { in: fechamentos.map((f) => f.siteReportEvidenceId).filter((x): x is string => !!x) } }, select: { id: true, aiRead: true } });
  const leituras = new Map(evSite.map((e) => [e.id, (e.aiRead as unknown as LeituraRelatorioSite | null) ?? null]));
  const pendentesSite = await tx.deliveryChangeRequest.findMany({ where: { kind: "CORRIGIR_SITE", status: "PENDENTE", targetId: { in: fechamentos.map((f) => f.id) } }, select: { targetId: true } });
  const comPedido = new Set(pendentesSite.map((x) => x.targetId));
  const ajustesAdm = new Map((await tx.motoboyDayAdjustment.findMany({ where: { shiftId } })).map((a) => [a.motoboyId, a]));
  const motoboys = await Promise.all(
    shift.motoboys.map(async (sm) => {
      const f = porMotoboy.get(sm.motoboyId) ?? null;
      const calc = await calcularMotoboyDoExpediente(tx, shiftId, sm.motoboyId);
      const conferenciaSite = f && (f.siteReportEvidenceId || f.siteCount > 0) ? conferirRelatorioSite({ count: f.siteCount, cents: f.siteFeesCents, temFoto: !!f.siteReportEvidenceId }, f.siteReportEvidenceId ? leituras.get(f.siteReportEvidenceId) ?? null : null) : null;
      return { motoboyId: sm.motoboyId, nome: sm.motoboy.nickname || sm.motoboy.fullName, calculo: calc, fechamento: f, conferenciaSite, correcaoSitePendente: !!f && comPedido.has(f.id), ajusteAdm: ajustesAdm.get(sm.motoboyId) ? { totalCents: ajustesAdm.get(sm.motoboyId)!.finalCents, baseCents: ajustesAdm.get(sm.motoboyId)!.baseCents, motivo: ajustesAdm.get(sm.motoboyId)!.reason } : null };
    })
  );
  motoboys.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  const excepcionais = movs.filter(ehSaidaExcepcional);
  return {
    shift: { id: shift.id, status: shift.status, businessDate: shift.businessDate },
    ajudaCombustivelCents: AJUDA_COMBUSTIVEL_CENTS,
    motoboys,
    faltamFechar: motoboys.filter((m) => !m.fechamento).map((m) => m.nome),
    totais: {
      calculadoCents: fechamentos.reduce((a, f) => a + f.calculatedCents, 0),
      informadoCents: fechamentos.reduce((a, f) => a + f.reportedCents, 0),
      divergenciaCents: fechamentos.reduce((a, f) => a + f.divergenceCents, 0),
      dinheiroEntregueCents: fechamentos.reduce((a, f) => a + f.cashHandedCents, 0),
      cartaoCents: fechamentos.reduce((a, f) => a + f.cardTotalCents, 0),
      ajudaCombustivelCents: fechamentos.reduce((a, f) => a + f.fuelAidCents, 0),
    },
    caixa: { ...caixa, fechado: !!fechamentoCaixa, divergenciaCents: fechamentoCaixa?.divergenceCents ?? null },
    saidasExcepcionais: { qtd: excepcionais.length, totalCents: excepcionais.reduce((a, m) => a + m.amountCents, 0) },
    pendencias: { pedidos: pedidosPend, ocorrencias: ocorrPend[0] + ocorrPend[1] },
    encerramento: { pendencias: await pendenciasDoEncerramento(tx, shiftId), encerradoEm: shift.closedAt, nota: shift.closingNote },
    reclamacoes: await reclamacoesDoExpediente(tx, shiftId),
    valoresParaAnalisar: await valoresParaAnalisar(tx, shiftId),
    errosDoDia: await errosDoDia(tx, shiftId),
  };
}

/**
 * O que ainda está faltando pra encerrar o dia: motoboy que trabalhou e não foi fechado, maquininha que não voltou.
 * (Pedido esperando conferência da Administração NÃO trava: a Administração confere depois.)
 */
export async function lacunasDoEncerramento(tx: Tx, shiftId: string) {
  const [shift, fechados, maquininhas, pedidos, reclamacoes] = await Promise.all([
    tx.deliveryShift.findUnique({ where: { id: shiftId }, include: { motoboys: { include: { motoboy: { select: { fullName: true, nickname: true } } } } } }),
    tx.motoboyClosing.findMany({ where: { shiftId, status: "ATIVO" }, select: { motoboyId: true } }),
    tx.cardMachineAssignment.findMany({ where: { shiftId, returnedAt: null }, include: { machine: { select: { label: true } }, motoboy: { select: { fullName: true, nickname: true } } } }),
    tx.deliveryOrder.groupBy({ by: ["motoboyId"], where: { shiftId, status: "ATIVO" }, _count: true }),
    tx.complaint.findMany({ where: { shiftId, status: "ATIVO", OR: [{ resolution: null }, { customerMood: null }] }, select: { customerName: true, orderNumber: true } }),
  ]);
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  const feitos = new Set(fechados.map((f) => f.motoboyId));
  const comEntrega = new Set(pedidos.map((x) => x.motoboyId));
  const naoFechados: { motoboyId: string; nome: string }[] = [];
  for (const sm of shift.motoboys) {
    if (feitos.has(sm.motoboyId)) continue;
    const c = await calcularMotoboyDoExpediente(tx, shiftId, sm.motoboyId);
    const trabalhou = comEntrega.has(sm.motoboyId) || c.reentregaCents + c.retornoCents + c.extrasCents > 0;
    if (trabalhou) naoFechados.push({ motoboyId: sm.motoboyId, nome: sm.motoboy.nickname || sm.motoboy.fullName });
  }
  return {
    naoFechados,
    reclamacoes,
    maquininhas: maquininhas.map((m) => ({ assignmentId: m.id, motoboyId: m.motoboyId, label: m.machine.label, nome: m.motoboy.nickname || m.motoboy.fullName })),
  };
}

export async function pendenciasDoEncerramento(tx: Tx, shiftId: string): Promise<string[]> {
  const l = await lacunasDoEncerramento(tx, shiftId);
  const out: string[] = [];
  for (const n of l.naoFechados) out.push(`${n.nome} ainda não foi fechado`);
  for (const r of l.reclamacoes) out.push(`Reclamação${r.customerName ? ` de ${r.customerName}` : ""}${r.orderNumber ? ` (pedido #${r.orderNumber})` : ""} ainda sem resposta: foi solucionado? o cliente ficou tranquilo?`);
  for (const m of l.maquininhas) out.push(`A maquininha ${m.label} ainda está com ${m.nome}`);
  return out;
}

/**
 * "Encerrar e enviar o dia": exige o caixa fechado. Se faltar algo (motoboy sem fechar, maquininha na rua), só encerra
 * com confirmação + justificativa e o dia fica PENDENTE (documentação faltando) pra Administração ver. Depois disso o
 * expediente não aceita mais lançamentos; o dia seguinte abre normalmente.
 */
export async function encerrarExpediente(tx: Tx, p: { userId: string; shiftId: string; note?: string | null; confirmarPendencias?: boolean }) {
  const shift = await tx.deliveryShift.findUnique({ where: { id: p.shiftId } });
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  if (shift.status !== "ABERTO") throw new RegraDeliveryError("EXPEDIENTE_FECHADO", "Esse dia já foi encerrado.");
  if (!(await fechamentoAtivo(tx, p.shiftId))) {
    throw new RegraDeliveryError("CAIXA_NAO_FECHADO", "Feche o caixa (conte o dinheiro e mande a foto) antes de encerrar o dia.");
  }
  const lacunas = await lacunasDoEncerramento(tx, p.shiftId);
  const pendencias = await pendenciasDoEncerramento(tx, p.shiftId);
  const nota = p.note?.trim() ?? "";
  if (pendencias.length > 0 && (!p.confirmarPendencias || nota.length < 5)) {
    throw new RegraDeliveryError("PENDENCIAS_NO_ENCERRAMENTO", `Ainda falta: ${pendencias.join("; ")}. Resolva, ou confirme e explique o motivo para encerrar mesmo assim.`);
  }
  const up = await tx.deliveryShift.update({
    where: { id: p.shiftId },
    data: { status: pendencias.length > 0 ? "PENDENTE" : "FECHADO", closedAt: new Date(), closedById: p.userId, closingNote: nota || null, closingPendencies: pendencias },
  });
  // O que ficou na rua (maquininha, motoboy sem fechar) vira pendência pra cobrar no dia seguinte.
  await registrarPendenciasDoEncerramento(tx, { userId: p.userId, shiftId: p.shiftId, naoFechados: lacunas.naoFechados, maquininhas: lacunas.maquininhas });
  await logAudit(tx, { actorId: p.userId, action: "SHIFT_CLOSED", targetType: "DeliveryShift", targetId: p.shiftId, metadata: { status: up.status, pendencias, note: nota || null } });
  return up;
}

/** Só a Administração: reabre o dia (e o caixa, se estava fechado) pra corrigir algo. Fica no histórico. */
export async function reabrirExpediente(tx: Tx, p: { userId: string; shiftId: string; reason: string }) {
  const shift = await tx.deliveryShift.findUnique({ where: { id: p.shiftId } });
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  if (shift.status === "ABERTO") throw new RegraDeliveryError("EXPEDIENTE_JA_ABERTO", "Esse dia já está aberto.");
  if (p.reason.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe o motivo da reabertura.");
  if (await fechamentoAtivo(tx, p.shiftId)) await reabrirCaixa(tx, { userId: p.userId, shiftId: p.shiftId, reason: p.reason });
  await removerPendenciasAutomaticasDoDia(tx, p.shiftId);
  const up = await tx.deliveryShift.update({ where: { id: p.shiftId }, data: { status: "ABERTO", closedAt: null, closedById: null, closingNote: null, closingPendencies: [] } });
  await logAudit(tx, { actorId: p.userId, action: "SHIFT_REOPENED", targetType: "DeliveryShift", targetId: p.shiftId, metadata: { reason: p.reason.trim(), anterior: shift.status } });
  return up;
}

/** Últimos dias (Administração): status, caixa e o que ficou faltando. */
export async function listarDias(tx: Tx, limite = 20) {
  const shifts = await tx.deliveryShift.findMany({
    orderBy: { businessDate: "desc" }, take: limite,
    include: { closings: { where: { reopenedAt: null }, take: 1 }, motoboyClosings: { where: { status: "ATIVO" }, select: { id: true, calculatedCents: true, cardTotalCents: true, cardReportEvidenceId: true, motoboy: { select: { fullName: true, nickname: true } } } } },
  });
  const ids = Array.from(new Set(shifts.flatMap((s) => [s.openedById, s.closedById ?? ""]).filter(Boolean)));
  const us = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, employee: { select: { fullName: true } } } });
  const nome = new Map(us.map((u) => [u.id, u.employee?.fullName ?? u.username]));
  return shifts.map((s) => ({
    id: s.id, data: s.businessDate.toISOString().slice(0, 10), status: s.status, abertoPor: s.openedByName ?? nome.get(s.openedById) ?? "—",
    encerradoPor: s.closedById ? nome.get(s.closedById) ?? "—" : null, encerradoEm: s.closedAt, nota: s.closingNote, pendencias: s.closingPendencies,
    caixa: s.closings[0] ? { contadoCents: s.closings[0].countedCents, divergenciaCents: s.closings[0].divergenceCents, motivo: s.closings[0].divergenceReason } : null,
    totalMotoboysCents: s.motoboyClosings.reduce((a, m) => a + m.calculatedCents, 0),
    fechamentos: s.motoboyClosings.map((m) => ({ id: m.id, motoboy: m.motoboy.nickname || m.motoboy.fullName, cartaoCents: m.cardTotalCents, temExtrato: !!m.cardReportEvidenceId, extratoEvidenceId: m.cardReportEvidenceId })),
  }));
}

/**
 * Valores que a Administração analisa ao FECHAR o caixa: entrega de bairro que não está na tabela, ou com valor
 * diferente do da tabela (o valor do iFood na foto é menor que o pago ao motoboy e NÃO entra aqui: só fica guardado).
 */
export async function valoresParaAnalisar(tx: Tx, shiftId: string) {
  const pedidos = await tx.deliveryOrder.findMany({
    where: { shiftId, status: "ATIVO", OR: [{ feeProvisional: true }, { reviewReasons: { hasSome: ["TAXA_DIFERENTE_DA_TABELA", "BAIRRO_NAO_CADASTRADO"] } }] },
    include: { neighborhood: { select: { internalFeeCents: true } }, motoboy: { select: { fullName: true, nickname: true } } },
    orderBy: { createdAt: "asc" },
  });
  return pedidos.map((o) => ({
    id: o.id, numero: o.orderNumber, cliente: o.customerName, bairro: o.neighborhoodRaw, motoboy: o.motoboy.nickname || o.motoboy.fullName,
    pagoCents: o.internalFeeCents, tabelaCents: o.neighborhood?.internalFeeCents ?? null, fotoIfoodCents: o.ifoodFeeCents,
    motivo: o.neighborhoodId ? "Valor diferente da tabela" : "Bairro fora da tabela", conferido: o.reviewStatus === "APROVADO", evidenceId: o.evidenceId,
  }));
}

/** Pedidos errados do dia (vão no relatório do fechamento). */
export async function errosDoDia(tx: Tx, shiftId: string) {
  const incs = await tx.wrongOrderIncident.findMany({ where: { shiftId, status: "ATIVO" }, include: { products: true, motoboy: { select: { fullName: true, nickname: true } } }, orderBy: { createdAt: "asc" } });
  return incs.map((i) => ({
    id: i.id, numero: i.originalOrderNumber, cliente: i.customerName, motoboyReenvio: i.motoboy.nickname || i.motoboy.fullName, qtdCookies: i.products.reduce((a, x) => a + x.qtyAffected, 0),
    quemErrou: i.involvedName, taxaCents: i.reentregaFeeCents, prejuizoCents: i.totalCents, evidenceId: i.evidenceId,
  }));
}

/** O que seria apagado (só contagem, nada é alterado): mostrado antes da confirmação. */
export async function previaApagarExpediente(tx: Tx, shiftId: string) {
  const shift = await tx.deliveryShift.findUnique({ where: { id: shiftId } });
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  const where = { shiftId };
  const [entregas, erros, retornos, extras, movimentos, fechamentosCaixa, fechamentosMotoboy, pagamentos, reclamacoes] = await Promise.all([
    tx.deliveryOrder.count({ where }), tx.wrongOrderIncident.count({ where }), tx.motoboyReturn.count({ where }), tx.extraFee.count({ where }),
    tx.cashMovement.count({ where }), tx.cashClosing.count({ where }), tx.motoboyClosing.count({ where }),
    tx.motoboyPayment.count({ where: { cashMovement: { shiftId } } }),
    tx.complaint.count({ where }),
  ]);
  return { data: shift.businessDate.toISOString().slice(0, 10), status: shift.status, entregas, pedidosErrados: erros, retornos, taxasExtras: extras, movimentosCaixa: movimentos, fechamentosCaixa, fechamentosMotoboy, pagamentosEmDinheiro: pagamentos, reclamacoes };
}

/**
 * SÓ Administração, pra limpar um dia de TESTE: apaga de verdade o expediente e tudo que foi lançado nele
 * (entregas, caixa, fechamentos, ocorrências, maquininhas do dia e as fotos), pra poder abrir o dia de novo.
 * É a única exceção à regra de "nada é apagado": exige digitar APAGAR e fica registrada no histórico com as contagens.
 * Recusa se houver pagamento a motoboy em dinheiro ligado ao caixa desse dia (estorne o pagamento antes).
 */
export async function apagarExpedienteDeTeste(tx: Tx, p: { userId: string; shiftId: string; confirmacao: string }) {
  if (p.confirmacao.trim().toUpperCase() !== "APAGAR") throw new RegraDeliveryError("CONFIRMACAO_OBRIGATORIA", "Digite APAGAR para confirmar.");
  const shift = await tx.deliveryShift.findUnique({ where: { id: p.shiftId } });
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  const where = { shiftId: p.shiftId };

  const movs = await tx.cashMovement.findMany({ where, select: { id: true, evidenceId: true } });
  const pagamentos = await tx.motoboyPayment.count({ where: { cashMovementId: { in: movs.map((m) => m.id) } } });
  if (pagamentos > 0) {
    throw new RegraDeliveryError("TEM_PAGAMENTO", "Esse dia tem pagamento a motoboy em dinheiro. Estorne o pagamento (aba Pagamentos) antes de apagar o dia.");
  }

  const [closings, fechamentos, extras, retornos, erros, pedidos, rotas, atribuicoes, reclamacoes] = await Promise.all([
    tx.cashClosing.findMany({ where, select: { id: true, evidenceId: true } }),
    tx.motoboyClosing.findMany({ where, select: { id: true, siteReportEvidenceId: true, cardReportEvidenceId: true } }),
    tx.extraFee.findMany({ where, select: { id: true, evidenceId: true } }),
    tx.motoboyReturn.findMany({ where, select: { id: true, evidenceId: true } }),
    tx.wrongOrderIncident.findMany({ where, select: { id: true, evidenceId: true } }),
    tx.deliveryOrder.findMany({ where, select: { id: true, evidenceId: true } }),
    tx.deliveryRoute.findMany({ where, select: { id: true } }),
    tx.cardMachineAssignment.findMany({ where, select: { id: true } }),
    tx.complaint.findMany({ where, select: { id: true, evidenceId: true } }),
  ]);
  const evidencias = [
    shift.openingEvidenceId, ...movs.map((m) => m.evidenceId), ...closings.map((c) => c.evidenceId),
    ...fechamentos.flatMap((f) => [f.siteReportEvidenceId, f.cardReportEvidenceId]), ...extras.map((e) => e.evidenceId),
    ...retornos.map((r) => r.evidenceId), ...erros.map((e) => e.evidenceId), ...pedidos.map((o) => o.evidenceId), ...reclamacoes.map((c) => c.evidenceId),
  ].filter((x): x is string => !!x);
  const alvos = [...pedidos, ...erros, ...retornos, ...extras, ...movs, ...reclamacoes].map((x) => x.id);

  // Ordem respeita as chaves estrangeiras.
  const doDinheiro = await tx.cashMovement.findMany({ where: { shiftId: p.shiftId, pendencyId: { not: null } }, select: { pendencyId: true } });
  await tx.orderAgendaClosure.deleteMany({ where: { shiftId: p.shiftId } });
  await tx.complaint.deleteMany({ where });
  await tx.motoboyClosing.deleteMany({ where });
  await tx.extraFee.deleteMany({ where });
  await tx.motoboyReturn.deleteMany({ where });
  await tx.wrongOrderIncident.deleteMany({ where }); // produtos caem junto
  await tx.deliveryOrder.deleteMany({ where });
  await tx.deliveryRoute.deleteMany({ where });
  await tx.cardMachineAssignment.deleteMany({ where });
  await tx.cashClosing.deleteMany({ where });
  await tx.cashMovement.deleteMany({ where });
  await tx.motoboyPendency.deleteMany({ where });
  for (const id of new Set(doDinheiro.map((m) => m.pendencyId!))) await recalcularPendencia(tx, id);
  await tx.deliveryChangeRequest.deleteMany({ where: { targetId: { in: alvos } } });
  await tx.deliveryShift.delete({ where: { id: p.shiftId } }); // motoboys do dia caem junto
  await tx.evidence.deleteMany({ where: { id: { in: evidencias } } });

  const contagens = {
    entregas: pedidos.length, pedidosErrados: erros.length, retornos: retornos.length, taxasExtras: extras.length, movimentosCaixa: movs.length,
    fechamentosCaixa: closings.length, fechamentosMotoboy: fechamentos.length, rotas: rotas.length, maquininhas: atribuicoes.length, reclamacoes: reclamacoes.length, fotos: evidencias.length,
  };
  await logAudit(tx, {
    actorId: p.userId, action: "SHIFT_DELETED_TEST", targetType: "DeliveryShift", targetId: p.shiftId,
    metadata: { data: shift.businessDate.toISOString().slice(0, 10), statusAnterior: shift.status, ...contagens },
  });
  return contagens;
}
