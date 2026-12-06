import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { carregarView, editarEncomenda, nomesDeUsuarios, paraMensagem } from "@/lib/enc-pedidos";
import { MODELOS_MENSAGEM, linkWhatsapp, mensagemConfirmacao } from "@/lib/enc-mensagens";
import { editarEncomendaSchema } from "@/lib/enc-validations";
import { isoDe } from "@/lib/enc-tempo";
import { comandasDe, historicoDeImpressao } from "@/lib/enc-impressao-db";

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  try {
    const view = await carregarView(prisma, params.id);
    const [eventos, contatos, autorizacoes, pagamentos, anexos] = await Promise.all([
      prisma.orderEvent.findMany({ where: { orderId: params.id }, orderBy: { at: "asc" } }),
      prisma.orderContact.findMany({ where: { orderId: params.id }, orderBy: { at: "desc" } }),
      prisma.orderAuthorization.findMany({ where: { orderId: params.id }, orderBy: { requestedAt: "desc" } }),
      prisma.orderPayment.findMany({ where: { orderId: params.id }, orderBy: { createdAt: "asc" } }),
      prisma.orderAttachment.findMany({ where: { orderId: params.id }, select: { id: true, kind: true, mimeType: true, createdAt: true } }),
    ]);
    const nomes = await nomesDeUsuarios(prisma, [...eventos.map((e) => e.userId), ...contatos.map((c) => c.userId), ...autorizacoes.flatMap((a) => [a.requestedById, a.decidedById]), ...pagamentos.flatMap((p) => [p.receivedById, p.confirmedById])]);
    const ultimoAjuste = [...eventos].reverse().find((e) => e.action === "HORARIO_AJUSTADO");
    const horarioPedidoMin = typeof (ultimoAjuste?.before as any)?.hora === "number" ? (ultimoAjuste!.before as any).hora : null;
    const msg = paraMensagem(view, { horarioPedidoMin });
    const pedido = await prisma.customOrder.findUniqueOrThrow({ where: { id: params.id }, select: { originalForm: true, aiExtraction: true, cancelReason: true, pickedUpBy: true, pickedUpAt: true } });
    const [comanda] = await comandasDe(prisma, [params.id]);
    const historicoImpressao = await historicoDeImpressao(prisma, params.id);
    return NextResponse.json({
      impressao: comanda ? { ...comanda.impressao, historico: historicoImpressao } : null,
      view, nivel: g.level, especial: g.especial, originalForm: pedido.originalForm, cancelReason: pedido.cancelReason, pickedUpBy: pedido.pickedUpBy, pickedUpAt: pedido.pickedUpAt,
      eventos: eventos.map((e) => ({ id: e.id, action: e.action, por: e.userId ? nomes.get(e.userId) ?? "—" : "sistema", em: e.at.toISOString(), antes: e.before, depois: e.after, nota: e.note })),
      contatos: contatos.map((c) => ({ id: c.id, template: c.template, result: c.result, note: c.note, por: nomes.get(c.userId) ?? "—", em: c.at.toISOString() })),
      autorizacoes: autorizacoes.map((a) => ({ id: a.id, rule: a.rule, status: a.status, justification: a.justification, valueCents: a.valueCents, pedidoPor: nomes.get(a.requestedById) ?? "—", em: a.requestedAt.toISOString(), decididoPor: a.decidedById ? nomes.get(a.decidedById) ?? "—" : null, decisao: a.decisionNote })),
      pagamentos: pagamentos.map((p) => ({ id: p.id, method: p.method, isRefund: p.isRefund, state: p.state, amountCents: p.amountCents, confirmedCents: p.confirmedCents, payerName: p.payerName, transactionId: p.transactionId, scheduled: p.scheduled, attachmentId: p.attachmentId, note: p.note, recebidoPor: nomes.get(p.receivedById) ?? "—", confirmadoPor: p.confirmedById ? nomes.get(p.confirmedById) ?? "—" : null, em: p.createdAt.toISOString() })),
      anexos: anexos.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
      mensagens: {
        confirmacao: view.serviceStatus === "CONFIRMADA" ? mensagemConfirmacao(msg) : null,
        modelos: MODELOS_MENSAGEM.map((m) => ({ id: m.id, titulo: m.titulo, texto: m.texto(msg) })),
        whatsapp: view.phone ? linkWhatsapp(view.phone) : null,
      },
      horarioAjustado: ultimoAjuste ? { de: horarioPedidoMin, para: (ultimoAjuste.after as any)?.hora ?? view.pickupMin, em: ultimoAjuste.at.toISOString() } : null,
      dataIso: view.pickupDate ?? isoDe(new Date()),
    });
  } catch (e) { return tratarErroEnc(e); }
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, editarEncomendaSchema);
  if (l.resposta) return l.resposta;
  const d = l.data;
  try {
    await prisma.$transaction((tx) => editarEncomenda(tx, {
      id: params.id, userId: g.userId, versaoEsperada: d.versaoEsperada, justificativa: d.justificativa, customerName: d.customerName, phone: d.phone, dataIso: d.dataIso, minutos: d.horario,
      ehAdmin: g.level === "ADMIN" || g.especial, podeEspecial: g.especial, embalagem: d.embalagem, notes: d.notes, modality: d.modality, attendantName: d.attendantName, itens: d.itens, informedTotalCents: d.informedTotalCents, deliveryInfo: d.deliveryInfo,
    }));
    return NextResponse.json({ ok: true });
  } catch (e) { return tratarErroEnc(e); }
}
