import { IncidentErrorType, IncidentOrigin, ExtraFeeReason, ReturnReason, ProductDestination, Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { iaLigada } from "@/lib/ia-config";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { garantirMotoboyNoExpediente } from "@/lib/delivery-pedidos";
import { normalizarTexto } from "@/lib/bairros";
import type { LeituraProdutos } from "@/lib/comanda-produtos-ia";

type Tx = PrismaClient | Prisma.TransactionClient;

const inteiroNaoNegativo = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;

/** Foto: precisa existir, ser do tipo certo, do mesmo usuário e ainda não usada em nenhum lançamento. */
async function conferirFoto(tx: Tx, evidenceId: string | null | undefined, kind: string, userId: string) {
  if (!evidenceId) throw new RegraDeliveryError("FOTO_OBRIGATORIA", "A foto é obrigatória pra justificar o lançamento.");
  const f = await tx.evidence.findUnique({
    where: { id: evidenceId },
    select: { kind: true, uploadedById: true, aiRead: true, wrongOrder: { select: { id: true } }, motoboyReturn: { select: { id: true } }, extraFee: { select: { id: true } } },
  });
  if (!f || f.kind !== kind || f.uploadedById !== userId || f.wrongOrder || f.motoboyReturn || f.extraFee) {
    throw new RegraDeliveryError("FOTO_INVALIDA", "Foto inválida. Envie de novo.");
  }
  return f;
}

const PALAVRAS_VAZIAS = new Set(["com", "de", "do", "da", "e", "a", "o", "cookie", "cookies"]);
const tokens = (t: string) => normalizarTexto(t).split(/\s+/).filter((w) => w.length > 1 && !PALAVRAS_VAZIAS.has(w));

/** Mesmo produto? Ignora palavras de ligação e aceita nome abreviado ("Red Ninho" ⊂ "Cookie Red Velvet com Ninho"). */
export const mesmoProduto = (a: string, b: string) => {
  const x = normalizarTexto(a), y = normalizarTexto(b);
  if (x === y) return true;
  const tx = tokens(a), ty = tokens(b);
  if (tx.length === 0 || ty.length === 0) return false;
  const [menor, maior] = tx.length <= ty.length ? [tx, ty] : [ty, tx];
  return menor.every((w) => maior.includes(w));
};

export type ProdutoReenvio = {
  name: string;
  qtyAffected: number;
  qtyResent?: number;
  qtyReturned?: number;
  qtyLost?: number;
  unitPriceCents?: number | null;
  destination?: string | null;
};

/**
 * Reenvio de pedido errado (iFood, site próprio ou manual).
 *  - foto da comanda reimpressa OBRIGATÓRIA; mesmo digitando tudo na mão;
 *  - rota e motoboy do reenvio obrigatórios;
 *  - valor dos cookies = qtd afetada × preço unitário (da comanda ou digitado) — só do que foi afetado;
 *  - taxa de reentrega (+ retorno) vai pro motoboy; o valor dos cookies NUNCA vai pro pagamento.
 */
export async function registrarReenvio(
  tx: Tx,
  p: {
    userId: string;
    shiftId: string;
    origin: string;
    originalOrderNumber?: string | null;
    customerName?: string | null;
    motoboyId: string;
    routeId?: string | null;
    errorType: string;
    description: string;
    sector?: string | null;
    involvedName?: string | null;
    evidenceId?: string | null;
    comandaDeliveryFeeCents?: number | null;
    reentregaFeeCents?: number | null;
    returnFeeCents?: number | null;
    returnMotoboyId?: string | null;
    /** Quem levou o pedido errado na 1ª vez (informativo). */
    originalMotoboyId?: string | null;
    otherExpenseCents?: number | null;
    otherExpenseNote?: string | null;
    products: ProdutoReenvio[];
  }
) {
  if (!(p.origin in IncidentOrigin)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha a origem do pedido (iFood, site próprio ou manual).");
  if (!(p.errorType in IncidentErrorType)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha o tipo de erro.");
  if (p.description.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Descreva o que aconteceu.");
  if (!p.routeId) throw new RegraDeliveryError("ROTA_OBRIGATORIA", "Informe a rota do reenvio.");
  if (!inteiroNaoNegativo(p.reentregaFeeCents)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe a taxa adicional da reentrega (pode ser zero).");
  const returnFee = p.returnFeeCents ?? 0;
  const other = p.otherExpenseCents ?? 0;
  if (!inteiroNaoNegativo(returnFee) || !inteiroNaoNegativo(other)) throw new RegraDeliveryError("VALOR_INVALIDO", "Valor inválido.");
  if (other > 0 && !p.otherExpenseNote?.trim()) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique a outra despesa.");
  if (p.products.length === 0) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe pelo menos um produto enviado errado.");

  for (const pr of p.products) {
    if (!pr.name.trim()) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Todo produto precisa de nome.");
    if (!Number.isInteger(pr.qtyAffected) || pr.qtyAffected < 1) throw new RegraDeliveryError("DADOS_INCOMPLETOS", `Quantidade inválida em "${pr.name}".`);
    for (const q of [pr.qtyResent ?? 0, pr.qtyReturned ?? 0, pr.qtyLost ?? 0]) {
      if (!inteiroNaoNegativo(q) || q > pr.qtyAffected) throw new RegraDeliveryError("DADOS_INCOMPLETOS", `Reenviado/devolvido/perdido de "${pr.name}" não pode passar da quantidade afetada.`);
    }
    if (pr.unitPriceCents != null && !inteiroNaoNegativo(pr.unitPriceCents)) throw new RegraDeliveryError("VALOR_INVALIDO", `Valor inválido em "${pr.name}".`);
    if (pr.destination && !(pr.destination in ProductDestination)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", `Destino inválido em "${pr.name}".`);
  }

  const foto = await conferirFoto(tx, p.evidenceId, "COMANDA_REENVIO", p.userId);
  await garantirMotoboyNoExpediente(tx, p);

  const rota = await tx.deliveryRoute.findUnique({ where: { id: p.routeId } });
  if (!rota || rota.shiftId !== p.shiftId || rota.motoboyId !== p.motoboyId) {
    throw new RegraDeliveryError("ROTA_INVALIDA", "Essa rota não é desse motoboy neste expediente.");
  }
  if (p.returnMotoboyId) {
    const m = await tx.motoboy.findUnique({ where: { id: p.returnMotoboyId } });
    if (!m) throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Motoboy do retorno inexistente.");
  }

  const numero = p.originalOrderNumber?.trim() || null;
  const reasons: string[] = [];

  let originalOrderId: string | null = null;
  if (numero && p.origin === "IFOOD") {
    const orig = await tx.deliveryOrder.findFirst({ where: { shiftId: p.shiftId, source: "IFOOD", orderNumber: numero, status: "ATIVO" } });
    if (orig) originalOrderId = orig.id;
    else reasons.push("PEDIDO_ORIGINAL_NAO_LOCALIZADO");
  }
  if (numero) {
    const dup = await tx.wrongOrderIncident.findFirst({ where: { shiftId: p.shiftId, originalOrderNumber: numero, status: "ATIVO" } });
    if (dup) reasons.push("POSSIVEL_DUPLICIDADE");
  }

  // O que a IA leu da comanda (guardado no servidor, junto da foto).
  const leitura = (foto.aiRead as LeituraProdutos | null) ?? null;
  if (!leitura) {
    if (iaLigada()) reasons.push("IA_NAO_TENTADA");
  }
  else {
    if (leitura.status === "FALHOU") reasons.push("IA_FALHOU");
    if (leitura.qualidadeFoto === "ruim") reasons.push("FOTO_RUIM");
    if (leitura.descontoOuCombo) reasons.push("PRECO_COM_DESCONTO_OU_COMBO");
  }
  if (p.comandaDeliveryFeeCents == null) reasons.push("TAXA_COMANDA_NAO_INFORMADA");

  let productsCents = 0;
  const linhas = p.products.map((pr) => {
    const nome = pr.name.trim();
    const ia = leitura && leitura.status !== "FALHOU" ? leitura.itens.find((i) => mesmoProduto(i.nome, nome)) : undefined;
    let priceSource: "IA" | "MANUAL" | "CORRIGIDO" | "NAO_INFORMADO";
    if (pr.unitPriceCents == null) {
      priceSource = "NAO_INFORMADO";
      reasons.push(`PRECO_NAO_INFORMADO:${nome}`);
    } else if (ia && ia.unitCents != null) {
      priceSource = ia.unitCents === pr.unitPriceCents ? "IA" : "CORRIGIDO";
    } else {
      priceSource = "MANUAL";
      if (leitura && leitura.status !== "FALHOU" && !ia) reasons.push(`PRODUTO_NAO_ENCONTRADO_NA_COMANDA:${nome}`);
    }
    if (ia && pr.qtyAffected > ia.qtd) reasons.push(`QUANTIDADE_MAIOR_QUE_NA_COMANDA:${nome}`);
    const total = pr.unitPriceCents != null ? pr.qtyAffected * pr.unitPriceCents : null;
    if (total != null) productsCents += total;
    return {
      name: nome, qtyAffected: pr.qtyAffected, qtyResent: pr.qtyResent ?? 0, qtyReturned: pr.qtyReturned ?? 0, qtyLost: pr.qtyLost ?? 0,
      unitPriceCents: pr.unitPriceCents ?? null, totalCents: total, priceSource, comandaQty: ia?.qtd ?? null,
      destination: (pr.destination as ProductDestination | null) ?? null,
    };
  });

  const totalCents = productsCents + p.reentregaFeeCents + returnFee + other;
  const uniq = Array.from(new Set(reasons));

  const inc = await tx.wrongOrderIncident.create({
    data: {
      shiftId: p.shiftId, origin: p.origin as IncidentOrigin, originalOrderNumber: numero, originalOrderId, originalMotoboyId: p.originalMotoboyId || null,
      customerName: p.customerName?.trim() || null, motoboyId: p.motoboyId, routeId: p.routeId,
      errorType: p.errorType as IncidentErrorType, description: p.description.trim(),
      sector: p.sector?.trim() || null, involvedName: p.involvedName?.trim() || null,
      evidenceId: p.evidenceId!, comandaDeliveryFeeCents: p.comandaDeliveryFeeCents ?? null,
      reentregaFeeCents: p.reentregaFeeCents, returnFeeCents: returnFee,
      returnMotoboyId: returnFee > 0 ? (p.returnMotoboyId ?? p.motoboyId) : null,
      otherExpenseCents: other, otherExpenseNote: p.otherExpenseNote?.trim() || null,
      productsCents, totalCents,
      fieldOrigin: Object.fromEntries(linhas.map((l) => [l.name, l.priceSource])),
      reviewReasons: uniq, reviewStatus: uniq.length > 0 ? "PENDENTE" : "OK", createdById: p.userId,
      products: { create: linhas },
    },
    include: { products: true },
  });
  await logAudit(tx, {
    actorId: p.userId, action: "WRONG_ORDER_CREATED", targetType: "WrongOrderIncident", targetId: inc.id,
    metadata: { origin: p.origin, productsCents, reentregaFeeCents: p.reentregaFeeCents, returnFeeCents: returnFee, totalCents, review: uniq },
  });
  return inc;
}

/** Nunca apaga. */
export async function cancelarReenvio(tx: Tx, p: { userId: string; id: string; reason: string }) {
  const o = await tx.wrongOrderIncident.findUnique({ where: { id: p.id } });
  if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Ocorrência não encontrada.");
  if (o.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Essa ocorrência já está cancelada.");
  if (p.reason.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique o motivo do cancelamento.");
  const up = await tx.wrongOrderIncident.update({ where: { id: o.id }, data: { status: "CANCELADO", cancelReason: p.reason.trim(), cancelledAt: new Date(), cancelledById: p.userId } });
  await logAudit(tx, { actorId: p.userId, action: "WRONG_ORDER_CANCELLED", targetType: "WrongOrderIncident", targetId: o.id, metadata: { reason: p.reason.trim() } });
  return up;
}

export async function aprovarReenvio(tx: Tx, p: { userId: string; id: string; note?: string | null }) {
  const o = await tx.wrongOrderIncident.findUnique({ where: { id: p.id } });
  if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Ocorrência não encontrada.");
  if (o.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Ocorrência cancelada não precisa de conferência.");
  if (o.reviewStatus !== "PENDENTE") throw new RegraDeliveryError("SEM_PENDENCIA", "Essa ocorrência não tem pendência.");
  const up = await tx.wrongOrderIncident.update({ where: { id: o.id }, data: { reviewStatus: "APROVADO", reviewedById: p.userId, reviewedAt: new Date(), reviewNote: p.note?.trim() || null } });
  await logAudit(tx, { actorId: p.userId, action: "WRONG_ORDER_APPROVED", targetType: "WrongOrderIncident", targetId: o.id, metadata: { reasons: o.reviewReasons } });
  return up;
}

/** Responsabilidade só é confirmada pela Administração; antes disso é "em apuração". */
export async function definirResponsabilidade(tx: Tx, p: { userId: string; id: string; status: string }) {
  if (p.status !== "CONFIRMADA" && p.status !== "DESCARTADA" && p.status !== "EM_APURACAO") throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Situação inválida.");
  const o = await tx.wrongOrderIncident.findUnique({ where: { id: p.id } });
  if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Ocorrência não encontrada.");
  const up = await tx.wrongOrderIncident.update({ where: { id: o.id }, data: { responsibility: p.status } });
  await logAudit(tx, { actorId: p.userId, action: "WRONG_ORDER_RESPONSIBILITY", targetType: "WrongOrderIncident", targetId: o.id, metadata: { de: o.responsibility, para: p.status } });
  return up;
}

export async function registrarRetorno(
  tx: Tx,
  p: {
    userId: string; shiftId: string; motoboyId: string; orderNumber?: string | null; origin?: string | null; neighborhoodRaw?: string | null;
    reason: string; description: string; amountCents?: number | null; involvedName?: string | null; incidentId?: string | null; evidenceId?: string | null;
  }
) {
  if (!(p.reason in ReturnReason)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha o motivo do retorno.");
  if (p.origin && !(p.origin in IncidentOrigin)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Origem inválida.");
  if (p.description.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Descreva o retorno.");
  if (!Number.isInteger(p.amountCents) || (p.amountCents as number) <= 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Informe o valor adicional cobrado.");
  await conferirFoto(tx, p.evidenceId, "RETORNO", p.userId);
  await garantirMotoboyNoExpediente(tx, p);

  if (p.incidentId) {
    const inc = await tx.wrongOrderIncident.findUnique({ where: { id: p.incidentId } });
    if (!inc || inc.shiftId !== p.shiftId || inc.status !== "ATIVO") throw new RegraDeliveryError("OCORRENCIA_INVALIDA", "Pedido errado não encontrado ou cancelado.");
    // Não soma duas vezes: o retorno já pode ter sido lançado dentro do próprio pedido errado.
    if (inc.returnFeeCents > 0) throw new RegraDeliveryError("RETORNO_JA_NA_OCORRENCIA", "O retorno desse pedido errado já foi lançado na própria ocorrência. Não lance de novo.");
    const outro = await tx.motoboyReturn.findFirst({ where: { incidentId: p.incidentId, status: "ATIVO" } });
    if (outro) throw new RegraDeliveryError("RETORNO_DUPLICADO", "Esse pedido errado já tem um retorno registrado.");
  }

  const r = await tx.motoboyReturn.create({
    data: {
      shiftId: p.shiftId, motoboyId: p.motoboyId, orderNumber: p.orderNumber?.trim() || null, origin: (p.origin as IncidentOrigin | null) ?? null,
      neighborhoodRaw: p.neighborhoodRaw?.trim() || null, reason: p.reason as ReturnReason, description: p.description.trim(),
      amountCents: p.amountCents as number, involvedName: p.involvedName?.trim() || null, incidentId: p.incidentId ?? null,
      evidenceId: p.evidenceId!, createdById: p.userId,
    },
  });
  await logAudit(tx, { actorId: p.userId, action: "MOTOBOY_RETURN_CREATED", targetType: "MotoboyReturn", targetId: r.id, metadata: { amountCents: p.amountCents, incidentId: p.incidentId ?? null } });
  return r;
}

export async function cancelarRetorno(tx: Tx, p: { userId: string; id: string; reason: string }) {
  const o = await tx.motoboyReturn.findUnique({ where: { id: p.id } });
  if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Retorno não encontrado.");
  if (o.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Esse retorno já está cancelado.");
  if (p.reason.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique o motivo do cancelamento.");
  const up = await tx.motoboyReturn.update({ where: { id: o.id }, data: { status: "CANCELADO", cancelReason: p.reason.trim(), cancelledAt: new Date(), cancelledById: p.userId } });
  await logAudit(tx, { actorId: p.userId, action: "MOTOBOY_RETURN_CANCELLED", targetType: "MotoboyReturn", targetId: o.id, metadata: { reason: p.reason.trim() } });
  return up;
}

export async function registrarTaxaExtra(
  tx: Tx,
  p: {
    userId: string; shiftId: string; motoboyId: string; orderRef?: string | null; reason: string; description: string;
    requestedCents?: number | null; registeredCents?: number | null; evidenceId?: string | null;
  }
) {
  if (!(p.reason in ExtraFeeReason)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha o motivo da cobrança.");
  if (p.description.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Taxa extra precisa de justificativa detalhada.");
  if (!Number.isInteger(p.requestedCents) || (p.requestedCents as number) <= 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Informe o valor solicitado pelo motoboy.");
  if (!inteiroNaoNegativo(p.registeredCents)) throw new RegraDeliveryError("VALOR_INVALIDO", "Informe o valor registrado pra pagamento.");
  await conferirFoto(tx, p.evidenceId, "TAXA_EXTRA", p.userId);
  await garantirMotoboyNoExpediente(tx, p);

  const reasons: string[] = [];
  if (p.registeredCents !== p.requestedCents) reasons.push("VALOR_DIFERENTE_DO_SOLICITADO");
  if ((p.registeredCents as number) > (p.requestedCents as number)) reasons.push("VALOR_REGISTRADO_MAIOR_QUE_PEDIDO");

  const f = await tx.extraFee.create({
    data: {
      shiftId: p.shiftId, motoboyId: p.motoboyId, orderRef: p.orderRef?.trim() || null, reason: p.reason as ExtraFeeReason,
      description: p.description.trim(), requestedCents: p.requestedCents as number, registeredCents: p.registeredCents as number,
      evidenceId: p.evidenceId!, reviewReasons: reasons, reviewStatus: reasons.length ? "PENDENTE" : "OK", createdById: p.userId,
    },
  });
  await logAudit(tx, { actorId: p.userId, action: "EXTRA_FEE_CREATED", targetType: "ExtraFee", targetId: f.id, metadata: { requestedCents: p.requestedCents, registeredCents: p.registeredCents } });
  return f;
}

export async function cancelarTaxaExtra(tx: Tx, p: { userId: string; id: string; reason: string }) {
  const o = await tx.extraFee.findUnique({ where: { id: p.id } });
  if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Taxa extra não encontrada.");
  if (o.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Essa taxa extra já está cancelada.");
  if (p.reason.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique o motivo do cancelamento.");
  const up = await tx.extraFee.update({ where: { id: o.id }, data: { status: "CANCELADO", cancelReason: p.reason.trim(), cancelledAt: new Date(), cancelledById: p.userId } });
  await logAudit(tx, { actorId: p.userId, action: "EXTRA_FEE_CANCELLED", targetType: "ExtraFee", targetId: o.id, metadata: { reason: p.reason.trim() } });
  return up;
}

export async function aprovarTaxaExtra(tx: Tx, p: { userId: string; id: string; note?: string | null }) {
  const o = await tx.extraFee.findUnique({ where: { id: p.id } });
  if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Taxa extra não encontrada.");
  if (o.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Taxa cancelada não precisa de conferência.");
  if (o.reviewStatus !== "PENDENTE") throw new RegraDeliveryError("SEM_PENDENCIA", "Essa taxa não tem pendência.");
  const up = await tx.extraFee.update({ where: { id: o.id }, data: { reviewStatus: "APROVADO", reviewedById: p.userId, reviewedAt: new Date(), reviewNote: p.note?.trim() || null } });
  await logAudit(tx, { actorId: p.userId, action: "EXTRA_FEE_APPROVED", targetType: "ExtraFee", targetId: o.id });
  return up;
}

/**
 * Totais do expediente, sem contar nada duas vezes:
 *  - erros: indicador gerencial (preço de comanda dos cookies afetados + reentrega + retorno + outras despesas);
 *  - noPagamentoDosMotoboys: SÓ taxas (reentrega + retorno + taxas extras) — nunca o valor dos cookies.
 */
export async function resumoOcorrencias(tx: Tx, shiftId: string) {
  const [incs, rets, extras] = await Promise.all([
    tx.wrongOrderIncident.findMany({ where: { shiftId, status: "ATIVO" } }),
    tx.motoboyReturn.findMany({ where: { shiftId, status: "ATIVO" } }),
    tx.extraFee.findMany({ where: { shiftId, status: "ATIVO" } }),
  ]);
  const soma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const reentrega = soma(incs.map((i) => i.reentregaFeeCents));
  const retornoNasOcorrencias = soma(incs.map((i) => i.returnFeeCents));
  const retornosAvulsos = soma(rets.map((r) => r.amountCents));
  const retornosDeErro = soma(rets.filter((r) => r.incidentId).map((r) => r.amountCents));
  const outras = soma(incs.map((i) => i.otherExpenseCents));
  const produtos = soma(incs.map((i) => i.productsCents));
  const taxasExtras = soma(extras.map((e) => e.registeredCents));
  return {
    ocorrencias: incs.length,
    produtosCents: produtos,
    reentregaCents: reentrega,
    retornoCents: retornoNasOcorrencias + retornosAvulsos,
    outrasDespesasCents: outras,
    totalErrosCents: produtos + reentrega + retornoNasOcorrencias + outras + retornosDeErro,
    taxasExtrasCents: taxasExtras,
    noPagamentoDosMotoboysCents: reentrega + retornoNasOcorrencias + retornosAvulsos + taxasExtras,
  };
}
