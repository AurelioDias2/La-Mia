import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { statusDaDivergencia } from "@/lib/delivery-divergencia-status";
import { calcularMotoboyDoExpediente, totalCalculado } from "@/lib/delivery-fechamento";
import { iaLigada } from "@/lib/ia-config";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { bairroExato, normalizarTexto } from "@/lib/bairros";
import { CAMPOS_COMANDA, type CampoComanda, type LeituraComanda } from "@/lib/comanda-ia";

type Tx = PrismaClient | Prisma.TransactionClient;

export type Origem = "IA" | "MANUAL" | "CORRIGIDO" | "NAO_INFORMADO";

export async function garantirMotoboyNoExpediente(tx: Tx, p: { userId: string; shiftId: string; motoboyId: string }) {
  const shift = await tx.deliveryShift.findUnique({ where: { id: p.shiftId } });
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  if (shift.status !== "ABERTO") throw new RegraDeliveryError("EXPEDIENTE_FECHADO", "Esse expediente não está aberto.");
  const m = await tx.motoboy.findUnique({ where: { id: p.motoboyId } });
  if (!m || !m.active) throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Motoboy inativo ou inexistente.");
  const vinculo = await tx.deliveryShiftMotoboy.findUnique({ where: { shiftId_motoboyId: { shiftId: p.shiftId, motoboyId: p.motoboyId } } });
  if (!vinculo) {
    // Recebeu entrega sem ter sido marcado: entra no expediente, sinalizado.
    await tx.deliveryShiftMotoboy.create({ data: { shiftId: p.shiftId, motoboyId: p.motoboyId, addedById: p.userId, addedLate: true } });
    await logAudit(tx, { actorId: p.userId, action: "DELIVERY_SHIFT_MOTOBOY_ADDED", targetType: "DeliveryShift", targetId: p.shiftId, metadata: { motoboyId: p.motoboyId, automatico: true } });
  }
}

export async function criarRota(tx: Tx, p: { userId: string; shiftId: string; motoboyId: string }) {
  await garantirMotoboyNoExpediente(tx, p);
  const r = await tx.deliveryRoute.create({ data: { shiftId: p.shiftId, motoboyId: p.motoboyId, createdById: p.userId } });
  await logAudit(tx, { actorId: p.userId, action: "DELIVERY_ROUTE_CREATED", targetType: "DeliveryRoute", targetId: r.id, metadata: { motoboyId: p.motoboyId } });
  return r;
}

/** Retorno normal de rota: só marca a hora, não gera cobrança. */
export async function registrarRetornoRota(tx: Tx, p: { userId: string; routeId: string }) {
  const r = await tx.deliveryRoute.findUnique({ where: { id: p.routeId } });
  if (!r) throw new RegraDeliveryError("NAO_ENCONTRADO", "Rota não encontrada.");
  if (r.returnedAt) throw new RegraDeliveryError("ROTA_JA_RETORNOU", "Essa rota já teve o retorno registrado.");
  const up = await tx.deliveryRoute.update({ where: { id: r.id }, data: { returnedAt: new Date() } });
  await logAudit(tx, { actorId: p.userId, action: "DELIVERY_ROUTE_RETURNED", targetType: "DeliveryRoute", targetId: r.id });
  return up;
}

const igual = (a: string | null | undefined, b: string | null | undefined) => normalizarTexto(a ?? "") === normalizarTexto(b ?? "");

/** De onde veio cada campo: lido pela IA, digitado, ou lido e depois corrigido. Calculado no SERVIDOR a partir do resultado guardado da IA. */
export function origemDosCampos(
  leitura: LeituraComanda | null,
  enviados: Record<CampoComanda, string | number | null | undefined>,
  /** Campos que a regra manda digitar (a leitura da IA é ignorada neles). */
  somenteManuais: CampoComanda[] = []
): Record<CampoComanda, Origem> {
  const ia: Record<CampoComanda, string | number | null> = leitura
    ? {
        orderNumber: leitura.campos.orderNumber,
        customerName: leitura.campos.customerName,
        address: leitura.campos.address,
        neighborhood: leitura.campos.neighborhood,
        ifoodFee: leitura.campos.ifoodFeeCents,
        dateTime: leitura.campos.dateTime,
      }
    : { orderNumber: null, customerName: null, address: null, neighborhood: null, ifoodFee: null, dateTime: null };

  const out = {} as Record<CampoComanda, Origem>;
  for (const c of CAMPOS_COMANDA) {
    const env = enviados[c];
    const vazio = env === null || env === undefined || env === "";
    const lido = somenteManuais.includes(c) ? null : ia[c];
    if (vazio) out[c] = lido !== null ? "CORRIGIDO" : "NAO_INFORMADO"; // IA leu e a pessoa apagou
    else if (lido === null) out[c] = "MANUAL";
    else out[c] = igual(String(lido), String(env)) ? "IA" : "CORRIGIDO";
  }
  return out;
}

export async function registrarPedido(
  tx: Tx,
  p: {
    userId: string;
    shiftId: string;
    motoboyId: string;
    routeId?: string | null;
    source: "IFOOD" | "MANUAL";
    evidenceId?: string | null;
    orderNumber?: string | null;
    customerName?: string | null;
    address?: string | null;
    dateTime?: string | null;
    neighborhoodId?: string | null;
    neighborhoodRaw?: string | null;
    ifoodFeeCents?: number | null;
    /** Taxa interna digitada: em entrega MANUAL, ou provisória quando o bairro não está na tabela. */
    typedFeeCents?: number | null;
    manualReason?: string | null;
    alreadyInOwnSite?: boolean;
    notes?: string | null;
  }
) {
  if (!p.evidenceId) throw new RegraDeliveryError("FOTO_OBRIGATORIA", "A foto da comanda é obrigatória.");
  await garantirMotoboyNoExpediente(tx, p);

  if (p.routeId) {
    const rota = await tx.deliveryRoute.findUnique({ where: { id: p.routeId } });
    if (!rota || rota.shiftId !== p.shiftId || rota.motoboyId !== p.motoboyId) {
      throw new RegraDeliveryError("ROTA_INVALIDA", "Essa rota não é desse motoboy neste expediente.");
    }
  }

  const foto = await tx.evidence.findUnique({
    where: { id: p.evidenceId },
    select: { kind: true, uploadedById: true, aiRead: true, deliveryOrder: { select: { id: true } } },
  });
  if (!foto || foto.kind !== "COMANDA" || foto.uploadedById !== p.userId || foto.deliveryOrder) {
    throw new RegraDeliveryError("FOTO_INVALIDA", "Foto inválida. Envie a foto da comanda de novo.");
  }

  // O que a IA leu (guardado no servidor junto da foto — o cliente não consegue forjar). O que a pessoa DIGITA é o que vale;
  // o que ela não digitou (número, endereço, valor da entrega) é completado pela leitura da foto, quando houver.
  const leitura = (foto.aiRead as LeituraComanda | null) ?? null;
  const lido = leitura && leitura.status !== "FALHOU" ? leitura.campos : null;
  const reasons: string[] = [];
  const numeroDigitado = p.orderNumber?.trim() || null;
  let numero = numeroDigitado || lido?.orderNumber?.trim() || null;
  const numeroDaIA = !numeroDigitado && !!numero;
  const endereco = p.address?.trim() || lido?.address?.trim() || null;
  const ifoodFee = p.ifoodFeeCents ?? (p.source === "IFOOD" ? lido?.ifoodFeeCents ?? null : null);
  const motivo = p.manualReason?.trim() || null;
  if (p.source === "MANUAL" && (!motivo || motivo.length < 5)) {
    throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe o motivo do lançamento manual.");
  }

  // Bairro: da tabela oficial (preferido) ou texto livre (fica pendente).
  let bairro = null as null | { id: string; name: string; internalFeeCents: number; active: boolean };
  if (p.neighborhoodId) {
    bairro = await tx.neighborhood.findUnique({ where: { id: p.neighborhoodId } });
    if (!bairro || !bairro.active) throw new RegraDeliveryError("BAIRRO_INVALIDO", "Bairro inativo ou inexistente.");
  }
  const bairroTexto = p.neighborhoodRaw?.trim() || bairro?.name || null;
  if (!bairro && !bairroTexto) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe o bairro da entrega.");

  if (numero) {
    const dup = await tx.deliveryOrder.findFirst({ where: { shiftId: p.shiftId, source: p.source, orderNumber: numero, status: "ATIVO" } });
    if (dup) {
      // Número digitado repetido = duplicidade (barra). Número só lido pela IA pode ser leitura errada: registra sem o número e avisa.
      if (!numeroDaIA) throw new RegraDeliveryError("PEDIDO_DUPLICADO", `O pedido ${numero} já foi lançado hoje. Se é uma reentrega, use o registro de reentrega.`);
      reasons.push(`POSSIVEL_DUPLICIDADE:${numero}`);
      numero = null;
    }
  }

  // Taxa interna: congelada a partir da tabela (iFood) ou digitada (manual / provisória).
  let internalFeeCents: number | null = null;
  let feeProvisional = false;
  if (p.source === "IFOOD") {
    if (bairro) {
      // O valor que a atendente digita é o que a loja paga ao motoboy (o do iFood é menor porque a loja paga a taxa do iFood).
      // Se ela não digitar, vale a tabela; se digitar diferente da tabela, vai pra análise ao fechar o caixa.
      if (p.typedFeeCents != null && p.typedFeeCents >= 0) {
        internalFeeCents = p.typedFeeCents;
        if (p.typedFeeCents !== bairro.internalFeeCents) reasons.push("TAXA_DIFERENTE_DA_TABELA");
      } else internalFeeCents = bairro.internalFeeCents;
    } else {
      // Bairro fora da tabela: a atendente informa o valor do bairro (a foto da comanda já é
      // obrigatória). Fica como taxa provisória pra Direção avaliar nas Análises.
      if (p.typedFeeCents == null || p.typedFeeCents < 0) {
        throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Bairro fora da tabela: informe o valor do bairro pro motoboy.");
      }
      reasons.push("BAIRRO_NAO_CADASTRADO", "TAXA_PROVISORIA");
      internalFeeCents = p.typedFeeCents;
      feeProvisional = true;
    }
  } else {
    if (p.typedFeeCents == null || p.typedFeeCents < 0) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe o valor da entrega.");
    internalFeeCents = p.typedFeeCents;
    if (!bairro) {
      reasons.push("BAIRRO_NAO_CADASTRADO");
      feeProvisional = true;
    } else if (bairro.internalFeeCents !== p.typedFeeCents) reasons.push("TAXA_DIFERENTE_DA_TABELA");
  }

  if (!leitura) {
    if (iaLigada()) reasons.push("IA_NAO_TENTADA"); // com a IA desligada, tudo manual é o normal
  }
  else {
    if (leitura.status === "FALHOU") reasons.push("IA_FALHOU");
    // Campo que a IA não conseguiu ler não é problema: a pessoa digita nome e bairro, e número/endereço/valor são opcionais.
    if (leitura.status !== "FALHOU" && p.source === "IFOOD" && leitura.origemSugerida === "SITE_PROPRIO") reasons.push("PARECE_SITE_PROPRIO");
    if (leitura.qualidadeFoto === "ruim") reasons.push("FOTO_RUIM");
    // O valor lido na foto do iFood (menor que o pago ao motoboy) só fica guardado como informação: não gera divergência.
    // Bairro que a IA leu aponta pra um bairro cadastrado diferente do escolhido?
    if (leitura.campos.neighborhood) {
      const todos = await tx.neighborhood.findMany({ where: { active: true }, select: { id: true, name: true, aliases: true } });
      const lido = bairroExato(todos, leitura.campos.neighborhood);
      if (lido && bairro && lido.id !== bairro.id) reasons.push("BAIRRO_DIVERGENTE");
      if (!lido && bairro && !igual(leitura.campos.neighborhood, bairro.name)) reasons.push("BAIRRO_DIVERGENTE");
    }
  }

  const fieldOrigin = origemDosCampos(leitura, {
    orderNumber: numero, customerName: p.customerName, address: endereco,
    neighborhood: bairroTexto, ifoodFee, dateTime: p.dateTime,
  }, p.source === "IFOOD" && p.ifoodFeeCents != null ? ["ifoodFee"] : []);

  const pedido = await tx.deliveryOrder.create({
    data: {
      shiftId: p.shiftId, routeId: p.routeId ?? null, motoboyId: p.motoboyId, source: p.source,
      orderNumber: numero, customerName: p.customerName?.trim() || null, address: endereco,
      neighborhoodId: bairro?.id ?? null, neighborhoodRaw: bairroTexto,
      ifoodFeeCents: ifoodFee, internalFeeCents, feeProvisional,
      manualReason: motivo, alreadyInOwnSite: !!p.alreadyInOwnSite, notes: p.notes?.trim() || null,
      evidenceId: p.evidenceId, fieldOrigin, reviewReasons: Array.from(new Set(reasons)),
      reviewStatus: reasons.length > 0 ? "PENDENTE" : "OK", createdById: p.userId,
    },
  });
  await logAudit(tx, {
    actorId: p.userId, action: "DELIVERY_ORDER_CREATED", targetType: "DeliveryOrder", targetId: pedido.id,
    metadata: { source: p.source, internalFeeCents, ifoodFeeCents: ifoodFee, review: pedido.reviewReasons },
  });
  return pedido;
}

/** Nunca apaga: cancela com motivo (libera o número pra relançar certo). */
export async function cancelarPedido(tx: Tx, p: { userId: string; orderId: string; reason: string }) {
  const o = await tx.deliveryOrder.findUnique({ where: { id: p.orderId } });
  if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Pedido não encontrado.");
  if (o.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Esse pedido já está cancelado.");
  if (p.reason.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique o motivo do cancelamento.");
  const up = await tx.deliveryOrder.update({ where: { id: o.id }, data: { status: "CANCELADO", cancelReason: p.reason.trim(), cancelledAt: new Date(), cancelledById: p.userId } });
  await logAudit(tx, { actorId: p.userId, action: "DELIVERY_ORDER_CANCELLED", targetType: "DeliveryOrder", targetId: o.id, metadata: { reason: p.reason.trim() } });
  return up;
}

/** Conferência da Administração (a rota exige director). */
export async function aprovarPedido(tx: Tx, p: { userId: string; orderId: string; note?: string | null }) {
  const o = await tx.deliveryOrder.findUnique({ where: { id: p.orderId } });
  if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Pedido não encontrado.");
  if (o.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Pedido cancelado não precisa de conferência.");
  if (o.reviewStatus !== "PENDENTE") throw new RegraDeliveryError("SEM_PENDENCIA", "Esse pedido não tem pendência.");
  const up = await tx.deliveryOrder.update({
    where: { id: o.id },
    data: { reviewStatus: "APROVADO", reviewedById: p.userId, reviewedAt: new Date(), reviewNote: p.note?.trim() || null },
  });
  await logAudit(tx, { actorId: p.userId, action: "DELIVERY_ORDER_APPROVED", targetType: "DeliveryOrder", targetId: o.id, metadata: { reasons: o.reviewReasons } });
  return up;
}

/** Aprova de uma vez todas as entregas ativas do dia que esperam conferência (Administração, depois de olhar os valores). */
export async function aprovarTodosPedidos(tx: Tx, p: { userId: string; shiftId: string }) {
  const pend = await tx.deliveryOrder.findMany({ where: { shiftId: p.shiftId, status: "ATIVO", reviewStatus: "PENDENTE" }, select: { id: true } });
  if (pend.length === 0) throw new RegraDeliveryError("SEM_PENDENCIA", "Não há entregas esperando conferência.");
  await tx.deliveryOrder.updateMany({
    where: { id: { in: pend.map((x) => x.id) } },
    data: { reviewStatus: "APROVADO", reviewedById: p.userId, reviewedAt: new Date(), reviewNote: "Aprovada em lote pela Administração" },
  });
  await logAudit(tx, { actorId: p.userId, action: "DELIVERY_ORDERS_APPROVED_ALL", targetType: "DeliveryShift", targetId: p.shiftId, metadata: { quantidade: pend.length, pedidos: pend.map((x) => x.id) } });
  return { aprovados: pend.length };
}

/**
 * Só a Administração: muda o valor que a loja paga ao motoboy por uma entrega (a equipe pede em "Pedir correção").
 * Fica registrado o valor antigo e o novo; a entrega vira "conferida". Se o motoboy já foi fechado no dia, o total
 * congelado dele é refeito (o que ele informou continua igual, então a diferença aparece na divergência).
 */
/** Motoboy já fechado no dia: refaz o total congelado (a ajuda de combustível e o site próprio continuam os do fechamento). */
async function refazerFechamentoDoMotoboy(tx: Tx, shiftId: string, motoboyId: string, motivoDivergencia: string) {
  const f = await tx.motoboyClosing.findFirst({ where: { shiftId, motoboyId, status: "ATIVO" } });
  if (!f) return false;
  const calc = await calcularMotoboyDoExpediente(tx, shiftId, motoboyId);
  const calculatedCents = totalCalculado(calc, f.siteFeesCents, f.fuelAidCents);
  const divergenceCents = f.reportedCents - calculatedCents;
  await tx.motoboyClosing.update({
    where: { id: f.id },
    data: {
      ifoodCount: calc.ifoodCount, ifoodFeesCents: calc.ifoodFeesCents, manualCount: calc.manualCount, manualFeesCents: calc.manualFeesCents,
      calculatedCents, divergenceCents,
      divergenceStatus: statusDaDivergencia(f.divergenceStatus, f.divergenceCents, divergenceCents),
      divergenceReason: divergenceCents !== 0 && !(f.divergenceReason ?? "").trim() ? motivoDivergencia : f.divergenceReason,
    },
  });
  return true;
}

/**
 * A Administração passa uma entrega pro motoboy certo (foi lançada no errado). A entrega vai pra rota em aberto do novo motoboy
 * (ou uma rota nova); o valor e a foto continuam os mesmos. Se algum dos dois já fechou o dia, o total dele é refeito.
 */
export async function trocarMotoboyDaEntrega(tx: Tx, p: { userId: string; orderId: string; motoboyId: string; reason?: string | null }) {
  const o = await tx.deliveryOrder.findUnique({ where: { id: p.orderId } });
  if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Entrega não encontrada.");
  if (o.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Essa entrega foi cancelada.");
  if (o.motoboyId === p.motoboyId) throw new RegraDeliveryError("SEM_MUDANCA", "A entrega já está nesse motoboy.");
  await garantirMotoboyNoExpediente(tx, { userId: p.userId, shiftId: o.shiftId, motoboyId: p.motoboyId });
  const aberta = await tx.deliveryRoute.findFirst({ where: { shiftId: o.shiftId, motoboyId: p.motoboyId, returnedAt: null }, orderBy: { departedAt: "desc" } });
  const rotaId = aberta?.id ?? (await criarRota(tx, { userId: p.userId, shiftId: o.shiftId, motoboyId: p.motoboyId })).id;
  const motivo = p.reason?.trim() || null;
  await tx.deliveryOrder.update({
    where: { id: o.id },
    data: {
      motoboyId: p.motoboyId, routeId: rotaId,
      reviewNote: motivo ? `Motoboy trocado: ${motivo}` : "Motoboy trocado pela Administração",
      reviewReasons: Array.from(new Set([...o.reviewReasons, `MOTOBOY_TROCADO_ADM:${o.motoboyId}:${p.motoboyId}`])),
    },
  });
  const motivoDiv = "Entrega passada de/para esse motoboy pela Administração depois do fechamento";
  const refeitoDe = await refazerFechamentoDoMotoboy(tx, o.shiftId, o.motoboyId, motivoDiv);
  const refeitoPara = await refazerFechamentoDoMotoboy(tx, o.shiftId, p.motoboyId, motivoDiv);
  await logAudit(tx, { actorId: p.userId, action: "DELIVERY_ORDER_MOTOBOY_CHANGED", targetType: "DeliveryOrder", targetId: o.id, metadata: { de: o.motoboyId, para: p.motoboyId, motivo, fechamentosRefeitos: { de: refeitoDe, para: refeitoPara } } });
  return tx.deliveryOrder.findUniqueOrThrow({ where: { id: o.id } });
}

export async function alterarValorEntrega(tx: Tx, p: { userId: string; orderId: string; valueCents: number; reason?: string | null }) {
  const o = await tx.deliveryOrder.findUnique({ where: { id: p.orderId } });
  if (!o) throw new RegraDeliveryError("NAO_ENCONTRADO", "Entrega não encontrada.");
  if (o.status !== "ATIVO") throw new RegraDeliveryError("JA_CANCELADO", "Essa entrega foi cancelada.");
  if (!Number.isInteger(p.valueCents) || p.valueCents < 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Valor inválido.");
  if (o.internalFeeCents === p.valueCents) throw new RegraDeliveryError("SEM_MUDANCA", "Esse já é o valor lançado.");
  const motivo = p.reason?.trim() || null;
  const antes = o.internalFeeCents;

  await tx.deliveryOrder.update({
    where: { id: o.id },
    data: {
      internalFeeCents: p.valueCents, feeProvisional: false, reviewStatus: "APROVADO", reviewedById: p.userId, reviewedAt: new Date(),
      reviewNote: motivo ? `Valor alterado: ${motivo}` : "Valor alterado pela Administração",
      reviewReasons: Array.from(new Set([...o.reviewReasons, `VALOR_ALTERADO_ADM:${antes ?? -1}:${p.valueCents}`])),
    },
  });

  // Motoboy já fechado no dia: refaz o total congelado (a ajuda de combustível e o site próprio continuam os do fechamento).
  const refeito = await refazerFechamentoDoMotoboy(tx, o.shiftId, o.motoboyId, "Valor de entrega alterado pela Administração depois do fechamento");
  await logAudit(tx, { actorId: p.userId, action: "DELIVERY_ORDER_FEE_CHANGED", targetType: "DeliveryOrder", targetId: o.id, metadata: { antesCents: antes, depoisCents: p.valueCents, motivo, fechamentoRefeito: refeito } });
  return tx.deliveryOrder.findUniqueOrThrow({ where: { id: o.id } });
}
