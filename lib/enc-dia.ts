import type { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { configDeRegras, RegraEncomendaError } from "@/lib/enc-catalogo-db";
import { listarEncomendas } from "@/lib/enc-agenda";
import { textoEncomendasDoDia } from "@/lib/enc-mensagens";
import { paraMensagem } from "@/lib/enc-pedidos";
import type { ConfigRegras } from "@/lib/enc-regras";
import { dataDeIso, diaDaSemana, isoDe, somarDias } from "@/lib/enc-tempo";

type Tx = PrismaClient | Prisma.TransactionClient;

/** Próximo dia em que há retirada (pula os dias desligados, como o domingo). */
export function proximoDiaDeRetirada(cfg: ConfigRegras, hoje: Date): Date {
  for (let i = 1; i <= 7; i++) {
    const d = somarDias(hoje, i);
    if (cfg.horarios[diaDaSemana(d)]?.enabled) return d;
  }
  return somarDias(hoje, 1);
}

/** Link do WhatsApp para um número só de dígitos com DDD (acrescenta o 55). */
export const linkWhatsappDestino = (phone: string, texto?: string) => `https://wa.me/${phone.length <= 11 ? "55" : ""}${phone}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`;

/** Fecha a agenda do próximo dia de retirada (chamado ao abrir o caixa do Delivery). Repetir não muda nada. */
export async function fecharAgendaDoDia(tx: Tx, p: { businessDate: Date; userId: string; atendente: string; shiftId?: string | null }): Promise<{ id: string; dataIso: string }> {
  const cfg = await configDeRegras(tx);
  const alvo = proximoDiaDeRetirada(cfg, p.businessDate);
  const c = await tx.orderAgendaClosure.upsert({
    where: { date: alvo },
    update: {},
    create: { date: alvo, closedById: p.userId, closedByName: p.atendente.trim(), shiftId: p.shiftId ?? null },
  });
  await logAudit(tx, { actorId: p.userId, action: "ENCOMENDAS_AGENDA_FECHADA", targetType: "OrderAgendaClosure", targetId: c.id, metadata: { data: isoDe(alvo), atendente: p.atendente.trim() } });
  return { id: c.id, dataIso: isoDe(alvo) };
}

/** Se o expediente de teste for apagado, o fechamento que ele fez some junto (senão a agenda ficaria trancada sem motivo). */
export async function desfazerFechamentoDoExpediente(tx: Tx, shiftId: string) {
  await tx.orderAgendaClosure.deleteMany({ where: { shiftId } });
}

export type StatusDoDia = {
  dataIso: string;
  fechada: boolean;
  fechadaPor: string | null;
  fechadaEm: string | null;
  texto: string;
  quantidade: number;
  destinatarios: { id: string; nome: string; phone: string; whatsapp: string; enviado: boolean; enviadoEm: string | null; enviadoPor: string | null }[];
  pendente: boolean;
};

/** A lista do dia (texto pronto) + quem já recebeu. `dataIso` vazio = próximo dia fechado ainda em aberto, ou o mais recente. */
export async function statusDoDia(tx: Tx, dataIso: string): Promise<StatusDoDia> {
  const data = dataDeIso(dataIso);
  const [closure, recipients, pedidos] = await Promise.all([
    tx.orderAgendaClosure.findUnique({ where: { date: data }, include: { sends: true } }),
    tx.orderDayRecipient.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
    listarEncomendas(tx, { de: dataIso, ate: dataIso, incluirCanceladas: false }),
  ]);
  const doDia = pedidos.filter((v) => v.serviceStatus !== "RASCUNHO");
  const texto = textoEncomendasDoDia(data, doDia.map((v) => paraMensagem(v)), { atendente: closure?.closedByName ?? "—" });
  const destinatarios = recipients.map((r) => {
    const s = closure?.sends.find((x) => x.recipientId === r.id);
    return { id: r.id, nome: r.name, phone: r.phone, whatsapp: linkWhatsappDestino(r.phone, texto), enviado: !!s, enviadoEm: s?.sentAt.toISOString() ?? null, enviadoPor: s?.sentByName ?? null };
  });
  return {
    dataIso, fechada: !!closure, fechadaPor: closure?.closedByName ?? null, fechadaEm: closure?.closedAt.toISOString() ?? null,
    texto, quantidade: doDia.length, destinatarios, pendente: !!closure && destinatarios.some((d) => !d.enviado),
  };
}

/** Dia (hoje ou futuro) cuja lista ainda não foi enviada a todos. Null se nada pendente. */
export async function envioPendente(tx: Tx, hoje: Date): Promise<string | null> {
  const [fechamentos, recipients] = await Promise.all([
    tx.orderAgendaClosure.findMany({ where: { date: { gte: hoje } }, include: { sends: { select: { recipientId: true } } }, orderBy: { date: "asc" } }),
    tx.orderDayRecipient.findMany({ where: { active: true }, select: { id: true } }),
  ]);
  if (recipients.length === 0) return null;
  const f = fechamentos.find((c) => recipients.some((r) => !c.sends.some((s) => s.recipientId === r.id)));
  return f ? isoDe(f.date) : null;
}

/** Registra que o atendente mandou a lista para um destinatário (a mensagem exata fica guardada). */
export async function registrarEnvioDoDia(tx: Tx, p: { dataIso: string; recipientId: string; userId: string }) {
  const closure = await tx.orderAgendaClosure.findUnique({ where: { date: dataDeIso(p.dataIso) } });
  if (!closure) throw new RegraEncomendaError("AGENDA_ABERTA", "A agenda desse dia ainda não foi fechada. Ela fecha quando o caixa do Delivery é aberto.");
  const r = await tx.orderDayRecipient.findFirst({ where: { id: p.recipientId, active: true } });
  if (!r) throw new RegraEncomendaError("DESTINATARIO", "Destinatário não encontrado.");
  const ja = await tx.orderAgendaSend.findUnique({ where: { closureId_recipientId: { closureId: closure.id, recipientId: r.id } } });
  if (ja) return { jaRegistrado: true };
  const st = await statusDoDia(tx, p.dataIso);
  await tx.orderAgendaSend.create({ data: { closureId: closure.id, recipientId: r.id, sentById: p.userId, sentByName: closure.closedByName, text: st.texto } });
  await logAudit(tx, { actorId: p.userId, action: "ENCOMENDAS_LISTA_DO_DIA_ENVIADA", targetType: "OrderAgendaClosure", targetId: closure.id, metadata: { destinatario: r.name, data: p.dataIso } });
  return { jaRegistrado: false };
}

// ---------------------------------------------------------------- destinatários (quem recebe a lista)

export const limparTelefone = (t: string): string | null => {
  let d = t.replace(/\D/g, "");
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  return d.length === 10 || d.length === 11 ? d : null;
};

export async function listarDestinatarios(tx: Tx) {
  return tx.orderDayRecipient.findMany({ orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }], select: { id: true, name: true, phone: true, active: true } });
}

export async function salvarDestinatario(tx: Tx, p: { adminId: string; id?: string; nome: string; telefone: string; ativo?: boolean }) {
  const nome = p.nome.trim();
  if (nome.length < 2) throw new RegraEncomendaError("NOME", "Informe o nome.");
  const phone = limparTelefone(p.telefone);
  if (!phone) throw new RegraEncomendaError("TELEFONE", "Telefone inválido. Use DDD + número, ex.: (98) 98888-7777.");
  const r = p.id
    ? await tx.orderDayRecipient.update({ where: { id: p.id }, data: { name: nome, phone, ...(p.ativo === undefined ? {} : { active: p.ativo }) } })
    : await tx.orderDayRecipient.create({ data: { name: nome, phone, sortOrder: await tx.orderDayRecipient.count() } });
  await logAudit(tx, { actorId: p.adminId, action: "ENCOMENDAS_DESTINATARIO_SALVO", targetType: "OrderDayRecipient", targetId: r.id, metadata: { nome, ativo: r.active } });
  return r;
}
