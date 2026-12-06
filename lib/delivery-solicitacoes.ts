import { randomBytes } from "crypto";
import { ExtraFeeReason, Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { cancelarPedido, alterarValorEntrega, trocarMotoboyDaEntrega } from "@/lib/delivery-pedidos";
import { estornarMovimento } from "@/lib/delivery-caixa";
import { corrigirSiteDoFechamento } from "@/lib/delivery-fechamento";
import type { LeituraRelatorioSite } from "@/lib/relatorio-site-ia";
import { cancelarReenvio, cancelarRetorno, cancelarTaxaExtra, concederAdicional } from "@/lib/delivery-ocorrencias";
import { cancelarReclamacao } from "@/lib/delivery-reclamacoes";
import { ROTULO_CATEGORIA } from "@/lib/delivery-labels";
import { formatBRL } from "@/lib/money";
import { dataDoExpediente } from "@/lib/delivery-date";
import { MOTIVOS_TAXA_EXTRA } from "@/lib/delivery-labels";

type Tx = PrismaClient | Prisma.TransactionClient;

export const TIPOS_SOLICITACAO = {
  CANCELAR_PEDIDO: { alvo: "DeliveryOrder", rotulo: "Cancelar entrega" },
  TROCAR_MOTOBOY: { alvo: "DeliveryOrder", rotulo: "Trocar o motoboy da entrega" },
  ALTERAR_TAXA: { alvo: "DeliveryOrder", rotulo: "Alterar valor da entrega" },
  ESTORNAR_MOVIMENTO: { alvo: "CashMovement", rotulo: "Estornar lançamento do caixa" },
  CORRIGIR_SITE: { alvo: "MotoboyClosing", rotulo: "Corrigir valor do site próprio (foto do relatório)" },
  CANCELAR_REENVIO: { alvo: "WrongOrderIncident", rotulo: "Cancelar pedido errado/reenvio" },
  CANCELAR_RETORNO: { alvo: "MotoboyReturn", rotulo: "Cancelar retorno" },
  CANCELAR_TAXA_EXTRA: { alvo: "ExtraFee", rotulo: "Cancelar taxa extra" },
  CANCELAR_RECLAMACAO: { alvo: "Complaint", rotulo: "Cancelar reclamação" },
  ADICIONAL_MOTOBOY: { alvo: "Motoboy", rotulo: "Adicional do motoboy / entrega divergente" },
  OUTRO: { alvo: "OUTRO", rotulo: "Outro pedido" },
} as const;
export type TipoSolicitacao = keyof typeof TIPOS_SOLICITACAO;
const ROTULO_MOTIVO_ADICIONAL: Record<string, string> = MOTIVOS_TAXA_EXTRA;

/** Descrição do lançamento NA HORA do pedido (a Administração entende sem abrir nada) + confere que ainda está ativo. */
async function descrever(tx: Tx, kind: TipoSolicitacao, id: string): Promise<string> {
  const naoAchou = () => new RegraDeliveryError("NAO_ENCONTRADO", "Lançamento não encontrado.");
  const jaFoi = () => new RegraDeliveryError("JA_CANCELADO", "Esse lançamento já foi cancelado/estornado.");
  const moto = async (motoboyId: string) => {
    const m = await tx.motoboy.findUnique({ where: { id: motoboyId }, select: { fullName: true, nickname: true } });
    return m ? m.nickname || m.fullName : "—";
  };
  switch (kind) {
    case "CANCELAR_PEDIDO":
    case "TROCAR_MOTOBOY":
    case "ALTERAR_TAXA": {
      const o = await tx.deliveryOrder.findUnique({ where: { id } });
      if (!o) throw naoAchou();
      if (o.status !== "ATIVO") throw jaFoi();
      return `Entrega ${o.source === "IFOOD" ? "iFood" : "manual"}${o.orderNumber ? ` #${o.orderNumber}` : ""} · ${o.customerName ?? "sem nome"} · ${await moto(o.motoboyId)} · ${o.internalFeeCents != null ? formatBRL(o.internalFeeCents) : "sem valor"}`;
    }
    case "CORRIGIR_SITE": {
      const c = await tx.motoboyClosing.findUnique({ where: { id }, include: { motoboy: { select: { fullName: true, nickname: true } }, siteReportEvidence: { select: { aiRead: true } } } });
      if (!c) throw naoAchou();
      if (c.status !== "ATIVO") throw jaFoi();
      const lida = (c.siteReportEvidence?.aiRead as unknown as LeituraRelatorioSite | null) ?? null;
      return `Site próprio de ${c.motoboy.nickname || c.motoboy.fullName} · digitado ${formatBRL(c.siteFeesCents)} (${c.siteCount} entregas)${lida?.totalCents != null ? ` · a foto mostra ${formatBRL(lida.totalCents)}${lida.entregas != null ? ` (${lida.entregas} entregas)` : ""}` : ""}`;
    }
    case "ESTORNAR_MOVIMENTO": {
      const m = await tx.cashMovement.findUnique({ where: { id } });
      if (!m) throw naoAchou();
      if (m.status !== "ATIVO") throw jaFoi();
      return `${m.kind === "SAIDA" ? "Saída" : "Entrada"} de ${formatBRL(m.amountCents)} · ${ROTULO_CATEGORIA[m.category] ?? m.category} · ${m.party}`;
    }
    case "CANCELAR_REENVIO": {
      const o = await tx.wrongOrderIncident.findUnique({ where: { id } });
      if (!o) throw naoAchou();
      if (o.status !== "ATIVO") throw jaFoi();
      return `Pedido errado${o.originalOrderNumber ? ` #${o.originalOrderNumber}` : ""} · ${o.customerName ?? "sem nome"} · ${await moto(o.motoboyId)} · reentrega ${formatBRL(o.reentregaFeeCents)}`;
    }
    case "CANCELAR_RETORNO": {
      const o = await tx.motoboyReturn.findUnique({ where: { id } });
      if (!o) throw naoAchou();
      if (o.status !== "ATIVO") throw jaFoi();
      return `Retorno${o.orderNumber ? ` do pedido #${o.orderNumber}` : ""} · ${await moto(o.motoboyId)} · ${formatBRL(o.amountCents)}`;
    }
    case "CANCELAR_TAXA_EXTRA": {
      const o = await tx.extraFee.findUnique({ where: { id } });
      if (!o) throw naoAchou();
      if (o.status !== "ATIVO") throw jaFoi();
      return `Taxa extra${o.orderRef ? ` do pedido ${o.orderRef}` : ""} · ${await moto(o.motoboyId)} · ${formatBRL(o.registeredCents)}`;
    }
    case "CANCELAR_RECLAMACAO": {
      const o = await tx.complaint.findUnique({ where: { id } });
      if (!o) throw naoAchou();
      if (o.status !== "ATIVO") throw jaFoi();
      return `Reclamação${o.customerName ? ` de ${o.customerName}` : ""}${o.orderNumber ? ` (pedido #${o.orderNumber})` : ""} · ${o.description.slice(0, 80)}`;
    }
    default:
      throw new RegraDeliveryError("TIPO_INVALIDO", "Tipo de pedido inválido.");
  }
}

/** Qualquer pessoa com acesso ao Delivery pede; quem decide é só a Administração. */
export async function criarSolicitacao(tx: Tx, p: { userId: string; kind: TipoSolicitacao; targetId?: string | null; message: string; summary?: string | null; requestedCents?: number | null; requestedCount?: number | null; evidenceId?: string | null; extraReason?: string | null; orderRef?: string | null; newMotoboyId?: string | null }) {
  if (!(p.kind in TIPOS_SOLICITACAO)) throw new RegraDeliveryError("TIPO_INVALIDO", "Tipo de pedido inválido.");
  const message = p.message.trim() || (p.kind === "TROCAR_MOTOBOY" ? "Entrega lançada no motoboy errado." : "");
  if (message.length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique o que está errado (mínimo de 5 letras).");

  let summary: string;
  let targetId: string;
  if (p.kind === "OUTRO") {
    summary = p.summary?.trim() || "Pedido livre";
    targetId = randomBytes(8).toString("hex"); // sem alvo: cada pedido é único
  } else if (p.kind === "ADICIONAL_MOTOBOY") {
    // Adicional: a equipe PEDE (valor, motivo, foto); nada conta no pagamento até a Administração liberar.
    if (!p.targetId) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha o motoboy.");
    targetId = p.targetId;
    const m = await tx.motoboy.findUnique({ where: { id: targetId } });
    if (!m || !m.active) throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Motoboy inativo ou inexistente.");
    if (!p.extraReason || !(p.extraReason in ExtraFeeReason)) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha o motivo do adicional.");
    if (p.requestedCents == null || !Number.isInteger(p.requestedCents) || p.requestedCents <= 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Informe o valor do adicional que o motoboy pede.");
    if (!p.evidenceId) throw new RegraDeliveryError("FOTO_OBRIGATORIA", "A foto ou comprovante é obrigatória.");
    const f = await tx.evidence.findUnique({ where: { id: p.evidenceId }, select: { kind: true, uploadedById: true, wrongOrder: { select: { id: true } }, motoboyReturn: { select: { id: true } }, extraFee: { select: { id: true } } } });
    if (!f || f.kind !== "TAXA_EXTRA" || f.uploadedById !== p.userId || f.wrongOrder || f.motoboyReturn || f.extraFee) throw new RegraDeliveryError("FOTO_INVALIDA", "Foto inválida. Envie de novo.");
    const repetida = await tx.deliveryChangeRequest.findFirst({ where: { evidenceId: p.evidenceId } });
    if (repetida) throw new RegraDeliveryError("FOTO_INVALIDA", "Essa foto já foi usada em outro pedido.");
    const turno = await tx.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
    if (!turno) throw new RegraDeliveryError("SEM_EXPEDIENTE", "Abra o expediente de hoje primeiro.");
    summary = `${m.nickname || m.fullName} · ${ROTULO_MOTIVO_ADICIONAL[p.extraReason] ?? p.extraReason} · pede ${formatBRL(p.requestedCents)}${p.orderRef?.trim() ? ` · pedido ${p.orderRef.trim()}` : ""}`;
  } else {
    if (!p.targetId) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha o lançamento.");
    targetId = p.targetId;
    summary = await descrever(tx, p.kind, targetId);
    const ja = await tx.deliveryChangeRequest.findFirst({ where: { targetType: TIPOS_SOLICITACAO[p.kind].alvo, targetId, status: "PENDENTE" } });
    if (ja) throw new RegraDeliveryError("SOLICITACAO_JA_ENVIADA", "Já existe um pedido de correção pendente pra esse lançamento. Aguarde a Administração.");
  }

  // Pedido de mudança de valor: guarda o valor lançado agora, o que o motoboy diz que é, e a foto da entrega pra Administração conferir.
  let extra: { currentCents?: number | null; requestedCents?: number | null; requestedCount?: number | null; evidenceId?: string | null } = {};
  if (p.kind === "ALTERAR_TAXA") {
    const o = await tx.deliveryOrder.findUnique({ where: { id: targetId } });
    if (!o || o.status !== "ATIVO") throw new RegraDeliveryError("NAO_ENCONTRADO", "Entrega não encontrada ou já cancelada.");
    if (p.requestedCents == null || !Number.isInteger(p.requestedCents) || p.requestedCents < 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Digite o valor que o motoboy diz que é.");
    if (p.requestedCents === o.internalFeeCents) throw new RegraDeliveryError("SEM_MUDANCA", "Esse já é o valor lançado.");
    extra = { currentCents: o.internalFeeCents, requestedCents: p.requestedCents, evidenceId: o.evidenceId };
    summary = `${summary} · o motoboy diz que o valor certo é ${formatBRL(p.requestedCents)}`;
  }

  let novoMotoboyId: string | null = null;
  if (p.kind === "TROCAR_MOTOBOY") {
    const o = await tx.deliveryOrder.findUnique({ where: { id: targetId } });
    if (!o || o.status !== "ATIVO") throw new RegraDeliveryError("NAO_ENCONTRADO", "Entrega não encontrada ou já cancelada.");
    if (!p.newMotoboyId) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Escolha o motoboy que vai fazer essa entrega.");
    if (p.newMotoboyId === o.motoboyId) throw new RegraDeliveryError("SEM_MUDANCA", "A entrega já está nesse motoboy.");
    const novo = await tx.motoboy.findUnique({ where: { id: p.newMotoboyId } });
    if (!novo || !novo.active) throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Motoboy inativo ou inexistente.");
    novoMotoboyId = novo.id;
    summary = `${summary} · passar para ${novo.nickname || novo.fullName}`;
  }

  if (p.kind === "CORRIGIR_SITE") {
    const c = await tx.motoboyClosing.findUnique({ where: { id: targetId } });
    if (!c || c.status !== "ATIVO") throw new RegraDeliveryError("NAO_ENCONTRADO", "Fechamento não encontrado ou anulado.");
    if (p.requestedCents == null || !Number.isInteger(p.requestedCents) || p.requestedCents < 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Digite o valor correto do site para o motoboy.");
    const novaQtd = p.requestedCount ?? null;
    if (p.requestedCents === c.siteFeesCents && (novaQtd == null || novaQtd === c.siteCount)) throw new RegraDeliveryError("SEM_MUDANCA", "Esse já é o valor do site lançado.");
    extra = { currentCents: c.siteFeesCents, requestedCents: p.requestedCents, requestedCount: novaQtd, evidenceId: c.siteReportEvidenceId };
    summary = `${summary} · valor correto para o motoboy: ${formatBRL(p.requestedCents)}${novaQtd != null ? ` (${novaQtd} entregas)` : ""}`;
  }

  if (p.kind === "ADICIONAL_MOTOBOY") extra = { requestedCents: p.requestedCents, evidenceId: p.evidenceId };
  const s = await tx.deliveryChangeRequest.create({
    data: { kind: p.kind, targetType: TIPOS_SOLICITACAO[p.kind].alvo, targetId, summary, message, requestedById: p.userId, ...extra, newMotoboyId: novoMotoboyId, ...(p.kind === "ADICIONAL_MOTOBOY" ? { extraReason: p.extraReason, orderRef: p.orderRef?.trim() || null } : {}) },
  });
  await logAudit(tx, { actorId: p.userId, action: "DELIVERY_CHANGE_REQUESTED", targetType: "DeliveryChangeRequest", targetId: s.id, metadata: { kind: p.kind, alvo: targetId } });
  return s;
}

/**
 * Só a Administração. Aprovar EXECUTA a ação (cancelar/estornar, com o texto da pessoa como motivo) e marca como aprovada;
 * se a ação não puder ser feita (ex: caixa fechado), nada muda e o pedido continua pendente. Recusar exige uma explicação.
 */
export async function resolverSolicitacao(tx: Tx, p: { adminId: string; id: string; decisao: "APROVAR" | "RECUSAR"; note?: string | null; valueCents?: number | null }) {
  const s = await tx.deliveryChangeRequest.findUnique({ where: { id: p.id } });
  if (!s) throw new RegraDeliveryError("NAO_ENCONTRADO", "Pedido não encontrado.");
  if (s.status !== "PENDENTE") throw new RegraDeliveryError("JA_RESOLVIDA", "Esse pedido já foi respondido.");
  let note = p.note?.trim() ?? "";

  if (p.decisao === "RECUSAR") {
    if (note.length < 3) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Diga o motivo de recusar.");
  } else {
    const motivo = s.message;
    const dados = { userId: p.adminId, reason: motivo };
    switch (s.kind as TipoSolicitacao) {
      case "CANCELAR_PEDIDO": await cancelarPedido(tx, { ...dados, orderId: s.targetId }); break;
      case "TROCAR_MOTOBOY":
        if (!s.newMotoboyId) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Pedido sem o motoboy novo.");
        await trocarMotoboyDaEntrega(tx, { userId: p.adminId, orderId: s.targetId, motoboyId: s.newMotoboyId, reason: motivo });
        break;
      case "ALTERAR_TAXA":
        if (s.requestedCents == null) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Pedido sem o valor novo.");
        await alterarValorEntrega(tx, { userId: p.adminId, orderId: s.targetId, valueCents: s.requestedCents, reason: motivo });
        break;
      case "CORRIGIR_SITE":
        if (s.requestedCents == null) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Pedido sem o valor correto.");
        await corrigirSiteDoFechamento(tx, { userId: p.adminId, closingId: s.targetId, siteFeesCents: s.requestedCents, siteCount: s.requestedCount, reason: motivo });
        break;
      case "ESTORNAR_MOVIMENTO": await estornarMovimento(tx, { ...dados, movementId: s.targetId }); break;
      case "CANCELAR_REENVIO": await cancelarReenvio(tx, { ...dados, id: s.targetId }); break;
      case "CANCELAR_RETORNO": await cancelarRetorno(tx, { ...dados, id: s.targetId }); break;
      case "CANCELAR_TAXA_EXTRA": await cancelarTaxaExtra(tx, { ...dados, id: s.targetId }); break;
      case "ADICIONAL_MOTOBOY":
        if (s.requestedCents == null || !s.extraReason || !s.evidenceId) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Pedido de adicional incompleto.");
        {
          // A Administração pode liberar um valor diferente do pedido (pra mais ou pra menos); o pedido original fica guardado.
          const liberado = p.valueCents ?? s.requestedCents;
          await concederAdicional(tx, { adminId: p.adminId, requesterId: s.requestedById, motoboyId: s.targetId, orderRef: s.orderRef, reason: s.extraReason, description: s.message, cents: liberado, pediuCents: s.requestedCents, evidenceId: s.evidenceId, pedidoEm: s.createdAt });
          if (liberado !== s.requestedCents) note = `${note ? `${note} — ` : ""}valor liberado ${formatBRL(liberado)} (pedido: ${formatBRL(s.requestedCents)})`;
        }
        break;
      case "CANCELAR_RECLAMACAO": await cancelarReclamacao(tx, { ...dados, id: s.targetId }); break;
      default: break; // OUTRO: a Administração resolve por fora e registra aqui
    }
  }
  const up = await tx.deliveryChangeRequest.update({
    where: { id: s.id },
    data: { status: p.decisao === "APROVAR" ? "APROVADA" : "RECUSADA", resolvedById: p.adminId, resolvedAt: new Date(), resolutionNote: note || null },
  });
  await logAudit(tx, { actorId: p.adminId, action: p.decisao === "APROVAR" ? "DELIVERY_CHANGE_APPROVED" : "DELIVERY_CHANGE_REFUSED", targetType: "DeliveryChangeRequest", targetId: s.id, metadata: { kind: s.kind } });
  return up;
}

export async function listarSolicitacoes(tx: Tx, opts: { somentePendentes?: boolean; userId?: string } = {}) {
  const lista = await tx.deliveryChangeRequest.findMany({
    where: { ...(opts.somentePendentes ? { status: "PENDENTE" as const } : {}), ...(opts.userId ? { requestedById: opts.userId } : {}) },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 100,
  });
  const ids = Array.from(new Set(lista.flatMap((s) => [s.requestedById, s.resolvedById ?? ""]).filter(Boolean)));
  const usuarios = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, employee: { select: { fullName: true } } } });
  const nome = new Map(usuarios.map((u) => [u.id, u.employee?.fullName ?? u.username]));
  return lista.map((s) => ({ ...s, rotulo: TIPOS_SOLICITACAO[s.kind as TipoSolicitacao]?.rotulo ?? s.kind, solicitante: nome.get(s.requestedById) ?? "—", resolvidoPor: s.resolvedById ? nome.get(s.resolvedById) ?? "—" : null }));
}

export const contarPendentes = (tx: Tx) => tx.deliveryChangeRequest.count({ where: { status: "PENDENTE" } });
