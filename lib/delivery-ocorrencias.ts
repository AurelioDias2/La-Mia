import { IncidentErrorType, IncidentOrigin, ExtraFeeReason, ReturnReason, ProductDestination, Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { iaLigada } from "@/lib/ia-config";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { criarRota, garantirMotoboyNoExpediente } from "@/lib/delivery-pedidos";
import { normalizarTexto } from "@/lib/bairros";
import { dataDoExpediente } from "@/lib/delivery-date";
import { interpretarProdutos, lerProdutosComanda, type LeituraProdutos } from "@/lib/comanda-produtos-ia";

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
    /** Registro rápido do balcão: a leitura da foto e o preço dos cookies vêm DEPOIS, então a falta deles não vira pendência. */
    rapido?: boolean;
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
    if (iaLigada() && !p.rapido) reasons.push("IA_NAO_TENTADA");
  }
  else {
    if (leitura.status === "FALHOU") reasons.push("IA_FALHOU");
    if (leitura.qualidadeFoto === "ruim") reasons.push("FOTO_RUIM");
    if (leitura.descontoOuCombo) reasons.push("PRECO_COM_DESCONTO_OU_COMBO");
  }
  if (p.comandaDeliveryFeeCents == null && !p.rapido) reasons.push("TAXA_COMANDA_NAO_INFORMADA");
  if (p.rapido) reasons.push("NOVO_REENVIO");

  let productsCents = 0;
  const linhas = p.products.map((pr) => {
    const nome = pr.name.trim();
    const ia = leitura && leitura.status !== "FALHOU" ? leitura.itens.find((i) => mesmoProduto(i.nome, nome)) : undefined;
    let priceSource: "IA" | "MANUAL" | "CORRIGIDO" | "NAO_INFORMADO";
    if (pr.unitPriceCents == null) {
      priceSource = "NAO_INFORMADO";
      if (!p.rapido) reasons.push(`PRECO_NAO_INFORMADO:${nome}`);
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
      quickEntry: !!p.rapido,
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

/**
 * A Administração libera um adicional pedido pela equipe: só aqui o valor passa a contar no pagamento do motoboy.
 * Vale no expediente do dia do pedido (se já fechou, no expediente aberto de hoje). A foto foi conferida quando o pedido foi feito.
 */
export async function concederAdicional(
  tx: Tx,
  p: { adminId: string; requesterId: string; motoboyId: string; orderRef?: string | null; reason: string; description: string; cents: number; pediuCents?: number; evidenceId: string; pedidoEm: Date }
) {
  if (!(p.reason in ExtraFeeReason)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Pedido sem o motivo da cobrança.");
  if (!Number.isInteger(p.cents) || p.cents <= 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Pedido sem valor.");
  const usada = await tx.evidence.findUnique({ where: { id: p.evidenceId }, select: { extraFee: { select: { id: true } }, wrongOrder: { select: { id: true } }, motoboyReturn: { select: { id: true } } } });
  if (!usada || usada.extraFee || usada.wrongOrder || usada.motoboyReturn) throw new RegraDeliveryError("FOTO_INVALIDA", "A foto desse pedido já foi usada em outro lançamento.");
  let shift = await tx.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente(p.pedidoEm) } });
  if (!shift || shift.status !== "ABERTO") shift = await tx.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift || shift.status !== "ABERTO") throw new RegraDeliveryError("SEM_EXPEDIENTE", "Não há expediente aberto pra lançar esse adicional. Abra o expediente de hoje e aprove de novo.");
  await garantirMotoboyNoExpediente(tx, { userId: p.adminId, shiftId: shift.id, motoboyId: p.motoboyId });
  const f = await tx.extraFee.create({
    data: {
      shiftId: shift.id, motoboyId: p.motoboyId, orderRef: p.orderRef?.trim() || null, reason: p.reason as ExtraFeeReason,
      description: p.description.trim(), requestedCents: p.pediuCents ?? p.cents, registeredCents: p.cents, evidenceId: p.evidenceId,
      reviewStatus: "APROVADO", reviewReasons: [], reviewedById: p.adminId, reviewedAt: new Date(), createdById: p.requesterId,
    },
  });
  await logAudit(tx, { actorId: p.adminId, action: "EXTRA_FEE_GRANTED", targetType: "ExtraFee", targetId: f.id, metadata: { requesterId: p.requesterId, cents: p.cents, pediuCents: p.pediuCents ?? p.cents } });
  return f;
}

/** A Direção acrescenta um valor extra direto pro motoboy: já nasce aprovado, foto e justificativa são opcionais. */
export async function acrescentarExtraDirecao(
  tx: Tx,
  p: { adminId: string; shiftId: string; motoboyId: string; reason: string; cents: number; description?: string | null; orderRef?: string | null; evidenceId?: string | null }
) {
  if (!(p.reason in ExtraFeeReason)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha o motivo.");
  if (!Number.isInteger(p.cents) || p.cents <= 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Informe o valor.");
  if (p.evidenceId) await conferirFoto(tx, p.evidenceId, "TAXA_EXTRA", p.adminId);
  await garantirMotoboyNoExpediente(tx, { userId: p.adminId, shiftId: p.shiftId, motoboyId: p.motoboyId });
  const f = await tx.extraFee.create({
    data: {
      shiftId: p.shiftId, motoboyId: p.motoboyId, orderRef: p.orderRef?.trim() || null, reason: p.reason as ExtraFeeReason,
      description: p.description?.trim() || "Lançado pela Direção", requestedCents: p.cents, registeredCents: p.cents,
      evidenceId: p.evidenceId || null, reviewStatus: "APROVADO", reviewReasons: [], reviewedById: p.adminId, reviewedAt: new Date(), createdById: p.adminId,
    },
  });
  await logAudit(tx, { actorId: p.adminId, action: "EXTRA_FEE_BY_DIRECTION", targetType: "ExtraFee", targetId: f.id, metadata: { cents: p.cents, reason: p.reason } });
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


const NAO_IDENTIFICADO = /^\s*(ainda\s+)?n[aã]o\s+identificad[oa]\s*$/i;

/**
 * Registro RÁPIDO de reenvio (botão na própria entrega, ou atalho do painel quando o pedido original não está cadastrado).
 * A equipe só informa: foto da comanda reimpressa (obrigatória), quantos cookies foram errados, quem errou (ou "Ainda não
 * identificado"), o motoboy do reenvio e a taxa de entrega — a taxa DIGITADA é a que vale pro fechamento do motoboy.
 * Rota, origem, pedido original e motoboy do pedido original vêm do pedido. A leitura da foto roda depois (ver lerReenvioRapido).
 */
export async function registrarReenvioRapido(
  tx: Tx,
  p: {
    userId: string; shiftId: string; evidenceId: string | null | undefined;
    motoboyId: string; qtyWrong: number; reentregaFeeCents: number | null | undefined;
    originalOrderId?: string | null;
    origin?: string | null; originalOrderNumber?: string | null; customerName?: string | null; originalMotoboyId?: string | null;
    involvedName?: string | null; sector?: string | null;
  }
) {
  if (!Number.isInteger(p.qtyWrong) || p.qtyWrong < 1) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe quantos cookies foram errados.");
  if (!inteiroNaoNegativo(p.reentregaFeeCents)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Digite a taxa de entrega do reenvio.");

  let origin = p.origin ?? null;
  let numero = p.originalOrderNumber ?? null;
  let cliente = p.customerName ?? null;
  let motoboyOriginal = p.originalMotoboyId ?? null;
  if (p.originalOrderId) {
    const o = await tx.deliveryOrder.findUnique({ where: { id: p.originalOrderId } });
    if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Pedido original não encontrado.");
    if (o.shiftId !== p.shiftId) throw new RegraDeliveryError("PEDIDO_DE_OUTRO_DIA", "Esse pedido é de outro dia. Use o atalho do painel para registrar o reenvio.");
    origin = o.source === "IFOOD" ? "IFOOD" : "MANUAL";
    numero = o.orderNumber; cliente = o.customerName; motoboyOriginal = o.motoboyId;
  }
  if (!origin) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha de onde veio o pedido.");

  // Rota do reenvio: usa a que o motoboy tem em aberto hoje, senão cria.
  const aberta = await tx.deliveryRoute.findFirst({ where: { shiftId: p.shiftId, motoboyId: p.motoboyId, returnedAt: null }, orderBy: { departedAt: "desc" } });
  const rota = aberta ?? (await criarRota(tx, { userId: p.userId, shiftId: p.shiftId, motoboyId: p.motoboyId }));

  const quem = p.involvedName?.trim() && !NAO_IDENTIFICADO.test(p.involvedName) ? p.involvedName.trim() : null;
  const inc = await registrarReenvio(tx, {
    userId: p.userId, shiftId: p.shiftId, origin, originalOrderNumber: numero, customerName: cliente, motoboyId: p.motoboyId, routeId: rota.id,
    originalMotoboyId: motoboyOriginal, errorType: "OUTROS", description: `Reenvio registrado no balcão. Quem errou: ${quem ?? "ainda não identificado"}.`,
    sector: p.sector ?? null, involvedName: quem, evidenceId: p.evidenceId, reentregaFeeCents: p.reentregaFeeCents, rapido: true,
    products: [{ name: "Cookies errados", qtyAffected: p.qtyWrong }],
  });
  return inc;
}

/**
 * Leitura da comanda reimpressa em SEGUNDO PLANO (depois de salvar). Guarda o que a IA viu e deixa pra Administração:
 * taxa lida × digitada (e a diferença), leitura que falhou, foto ruim, quantidade maior que a da comanda. A taxa digitada
 * continua valendo. Se a comanda mostra preços, estima o valor dos cookies pela média (marcado "IA_MEDIA", só indicador).
 */
export async function lerReenvioRapido(tx: Tx, p: { incidentId: string; executor?: (img: { base64: string; mimeType: "image/jpeg" | "image/png" | "image/webp" }) => Promise<unknown> }) {
  const inc = await tx.wrongOrderIncident.findUnique({ where: { id: p.incidentId }, include: { products: true } });
  if (!inc) throw new RegraDeliveryError("NAO_ENCONTRADO", "Ocorrência não encontrada.");
  if (inc.readAt) return inc; // já lida
  if (!iaLigada() && !p.executor) return inc;
  const ev = await tx.evidence.findUnique({ where: { id: inc.evidenceId } });
  if (!ev) return inc;

  const imagem = { base64: Buffer.from(ev.data).toString("base64"), mimeType: ev.mimeType as "image/jpeg" | "image/png" | "image/webp" };
  const leitura: LeituraProdutos = p.executor ? interpretarProdutos(await p.executor(imagem)) : await lerProdutosComanda(imagem);
  await tx.evidence.update({ where: { id: ev.id }, data: { aiRead: leitura as unknown as Prisma.InputJsonValue, aiReadAt: new Date() } });

  const razoes = new Set(inc.reviewReasons);
  if (leitura.status === "FALHOU") razoes.add("LEITURA_FALHOU");
  else {
    if (leitura.qualidadeFoto === "ruim") razoes.add("FOTO_RUIM");
    if (leitura.descontoOuCombo) razoes.add("PRECO_COM_DESCONTO_OU_COMBO");
    if (leitura.taxaEntregaCents != null && leitura.taxaEntregaCents !== inc.reentregaFeeCents) razoes.add(`TAXA_LIDA_DIFERENTE:${inc.reentregaFeeCents}:${leitura.taxaEntregaCents}`);
    const qtdNaComanda = leitura.itens.reduce((a, i) => a + i.qtd, 0);
    const errados = inc.products.reduce((a, x) => a + x.qtyAffected, 0);
    if (qtdNaComanda > 0 && errados > qtdNaComanda) razoes.add("QUANTIDADE_MAIOR_QUE_NA_COMANDA:Cookies errados");
  }

  // Estimativa do valor dos cookies pela média dos preços lidos (só indicador gerencial; nunca vai pro motoboy).
  const comPreco = leitura.status === "FALHOU" ? [] : leitura.itens.filter((i) => i.unitCents != null);
  let productsCents = inc.productsCents, totalCents = inc.totalCents;
  if (comPreco.length > 0 && inc.products.length > 0) {
    const unidades = comPreco.reduce((a, i) => a + i.qtd, 0);
    const media = Math.round(comPreco.reduce((a, i) => a + (i.unitCents as number) * i.qtd, 0) / unidades);
    const prod = inc.products[0];
    productsCents = prod.qtyAffected * media;
    totalCents = productsCents + inc.reentregaFeeCents + inc.returnFeeCents + inc.otherExpenseCents;
    await tx.wrongOrderProduct.update({ where: { id: prod.id }, data: { unitPriceCents: media, totalCents: productsCents, priceSource: "IA_MEDIA" } });
  }

  const up = await tx.wrongOrderIncident.update({
    where: { id: inc.id },
    data: { readStatus: leitura.status, readFeeCents: leitura.taxaEntregaCents ?? null, readAt: new Date(), reviewReasons: Array.from(razoes), reviewStatus: inc.reviewStatus === "APROVADO" ? "APROVADO" : "PENDENTE", productsCents, totalCents },
  });
  await logAudit(tx, { actorId: null, action: "WRONG_ORDER_READ", targetType: "WrongOrderIncident", targetId: inc.id, metadata: { status: leitura.status, readFeeCents: leitura.taxaEntregaCents ?? null, typedFeeCents: inc.reentregaFeeCents } });
  return up;
}

/** Administração abriu o caso: deixa de ser "novo". */
export async function marcarReenvioVisto(tx: Tx, p: { id: string }) {
  return tx.wrongOrderIncident.updateMany({ where: { id: p.id, adminSeenAt: null }, data: { adminSeenAt: new Date() } });
}

/** Administração pede ajuste: a mensagem fica no caso (a equipe vê) e ele continua pendente. Nada é apagado. */
export async function pedirAjusteReenvio(tx: Tx, p: { userId: string; id: string; message: string }) {
  const o = await tx.wrongOrderIncident.findUnique({ where: { id: p.id } });
  if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Ocorrência não encontrada.");
  if (o.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Essa ocorrência está cancelada.");
  if (p.message.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escreva o que precisa ser ajustado.");
  const razoes = Array.from(new Set([...o.reviewReasons, "AJUSTE_SOLICITADO"]));
  const up = await tx.wrongOrderIncident.update({ where: { id: o.id }, data: { reviewNote: p.message.trim(), reviewReasons: razoes, reviewStatus: "PENDENTE", reviewedById: p.userId, reviewedAt: new Date(), adminSeenAt: o.adminSeenAt ?? new Date() } });
  await logAudit(tx, { actorId: p.userId, action: "WRONG_ORDER_ADJUST_REQUESTED", targetType: "WrongOrderIncident", targetId: o.id, metadata: { message: p.message.trim() } });
  return up;
}
