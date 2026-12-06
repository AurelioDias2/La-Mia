import { Prisma, PrismaClient, type CustomOrder, type CustomOrderItem, type OrderAuthRule, type OrderSpecialType, type OrderAuthorization, type OrderPayment } from "@prisma/client";
import { agendaFechada, msgAgendaFechada } from "@/lib/enc-agenda-fechada";
import { logAudit } from "@/lib/audit";
import { carregarCatalogo, configDeRegras, RegraEncomendaError } from "@/lib/enc-catalogo-db";
import { resumoFinanceiro, type ResumoFinanceiro } from "@/lib/enc-financeiro";
import { normalizarPalavraChave, sortearPalavraChave } from "@/lib/enc-palavra-chave";
import { calcularItens, type EntradaItem } from "@/lib/enc-preco";
import { ajustarHorario, msgDataBloqueada, validarAgendamento, type ConfigRegras, type Violacao } from "@/lib/enc-regras";
import { dataDeIso, isoDe } from "@/lib/enc-tempo";
import { dataDoExpediente } from "@/lib/delivery-date";
import type { PedidoMsg } from "@/lib/enc-mensagens";

type Tx = PrismaClient | Prisma.TransactionClient;
export { RegraEncomendaError };

export type NivelEnc = "ADMIN" | "RESPONSAVEL" | "OPERACIONAL";
export const podeConferir = (n: NivelEnc) => n === "ADMIN" || n === "RESPONSAVEL";

// ---------------------------------------------------------------- nomes das pessoas (conta individual)

export async function nomesDeUsuarios(tx: Tx, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const lista = [...new Set(ids.filter((x): x is string => !!x))];
  if (lista.length === 0) return new Map();
  const us = await tx.user.findMany({ where: { id: { in: lista } }, select: { id: true, username: true, employee: { select: { fullName: true } } } });
  return new Map(us.map((u) => [u.id, u.employee?.fullName ?? u.username]));
}

/** Funcionários que podem ser escolhidos como responsáveis pelo atendimento: contas ativas com acesso a Encomendas (e a Administração). */
export async function funcionariosDoAtendimento(tx: Tx) {
  const us = await tx.user.findMany({
    where: { status: "ATIVO", OR: [{ ordersAccess: { not: null } }, { role: "DIRETOR_ADMIN" }] },
    select: { id: true, username: true, employee: { select: { fullName: true } } },
    orderBy: { username: "asc" },
  });
  return us.map((u) => ({ id: u.id, nome: u.employee?.fullName ?? u.username }));
}

// ---------------------------------------------------------------- visão do pedido

export type PedidoCompleto = CustomOrder & { items: CustomOrderItem[]; payments: OrderPayment[]; authorizations: OrderAuthorization[] };
export const incluirTudo = { items: { orderBy: { sortOrder: "asc" as const } }, payments: true, authorizations: true };

export type CampoFaltante = string;
export function camposFaltantes(o: Pick<CustomOrder, "customerName" | "phone" | "pickupDate" | "pickupMin"> & { items: unknown[]; specialType?: OrderSpecialType | null; historical?: boolean }): CampoFaltante[] {
  const f: string[] = [];
  if (!o.customerName?.trim()) f.push("Nome do cliente");
  if (!o.phone && !o.specialType && !o.historical) f.push("Telefone/WhatsApp"); // patrocínio/parceria e registros históricos (ex.: loja parceira) podem não ter telefone
  if (!o.pickupDate) f.push("Data da retirada");
  if (o.pickupMin === null) f.push("Horário da retirada");
  if (o.items.length === 0) f.push("Produtos");
  return f;
}

export const regrasAutorizadas = (o: { authorizations: OrderAuthorization[] }): OrderAuthRule[] => o.authorizations.filter((a) => a.status === "APROVADA").map((a) => a.rule);

export function violacoesDoPedido(o: PedidoCompleto, cfg: ConfigRegras, hoje: Date): Violacao[] {
  if (!o.pickupDate) return [];
  const aprovadas = regrasAutorizadas(o);
  let v = validarAgendamento(cfg, { data: o.pickupDate, minutos: o.pickupMin, hoje, ignorarAntecedencia: o.historical });
  // domingo e dia desabilitado são a mesma autorização ("DOMINGO"); entrega e preço têm regras próprias abaixo
  v = v.filter((x) => !aprovadas.includes(x.regra));
  if (o.modality === "ENTREGA" && !aprovadas.includes("ENTREGA")) v.push({ regra: "ENTREGA", mensagem: "Entrega só com autorização da Administração (o cardápio oficial é só retirada)." });
  if (o.informedTotalCents !== null && o.informedTotalCents !== o.calculatedCents && !aprovadas.includes("PRECO")) {
    v.push({ regra: "PRECO", mensagem: "O valor informado no formulário difere do calculado pelo cardápio. Corrija o valor ou solicite autorização." });
  }
  return v;
}

export type PedidoView = {
  id: string; number: number; customerName: string | null; phone: string | null; pickupDate: string | null; pickupMin: number | null;
  modality: CustomOrder["modality"]; serviceStatus: CustomOrder["serviceStatus"]; productionStatus: CustomOrder["productionStatus"]; fulfillmentStatus: CustomOrder["fulfillmentStatus"];
  totalCents: number; calculatedCents: number; informedTotalCents: number | null; shippingCents: number; keyword: string | null; notes: string | null;
  attendant: { id: string; nome: string } | null; attendantNote: string | null; attendantName: string | null; specialType: OrderSpecialType | null; packaging: string | null; createdBy: string; createdAt: string; confirmedBy: string | null; confirmedAt: string | null;
  historical: boolean; version: number; aiStatus: string | null; deliveryInfo: unknown;
  items: { id: string; kind: CustomOrderItem["kind"]; label: string; quantity: number; unitPriceCents: number; addonCents: number; totalCents: number; fruits: boolean; sizeCm: number | null; massa: string | null; recheio: string | null; flavor: string | null; category: CustomOrderItem["category"] }[];
  fin: ResumoFinanceiro;
  faltando: string[];
  violacoes: Violacao[];
  autorizacoesPendentes: number;
  preReservaVencida: boolean;
  pagamentosAbertos: number;
};

export function montarView(o: PedidoCompleto, cfg: ConfigRegras, hoje: Date, nomes: Map<string, string>, agora: Date = new Date()): PedidoView {
  const fin = resumoFinanceiro({ totalCents: o.totalCents, depositPercent: o.depositPercent }, o.payments.map((p) => ({ state: p.state, isRefund: p.isRefund, amountCents: p.amountCents, confirmedCents: p.confirmedCents })));
  const aguardando = o.serviceStatus === "AGUARDANDO_PAGAMENTO" || o.serviceStatus === "AGUARDANDO_AUTORIZACAO";
  return {
    id: o.id, number: o.number, customerName: o.customerName, phone: o.phone, pickupDate: o.pickupDate ? isoDe(o.pickupDate) : null, pickupMin: o.pickupMin,
    modality: o.modality, serviceStatus: o.serviceStatus, productionStatus: o.productionStatus, fulfillmentStatus: o.fulfillmentStatus,
    totalCents: o.totalCents, calculatedCents: o.calculatedCents, informedTotalCents: o.informedTotalCents, shippingCents: o.shippingCents, keyword: o.keyword, notes: o.notes,
    attendant: o.attendantId ? { id: o.attendantId, nome: nomes.get(o.attendantId) ?? "—" } : null, attendantNote: o.attendantNote, attendantName: o.attendantName, specialType: o.specialType, packaging: o.packaging,
    createdBy: nomes.get(o.createdById) ?? "—", createdAt: o.createdAt.toISOString(), confirmedBy: o.confirmedById ? nomes.get(o.confirmedById) ?? "—" : null, confirmedAt: o.confirmedAt?.toISOString() ?? null,
    historical: o.historical, version: o.version, aiStatus: o.aiStatus, deliveryInfo: o.deliveryInfo,
    items: o.items.map((i) => ({ id: i.id, kind: i.kind, label: i.label, quantity: i.quantity, unitPriceCents: i.unitPriceCents, addonCents: i.addonCents, totalCents: i.totalCents, fruits: i.fruits, sizeCm: i.sizeCm, massa: i.massa, recheio: i.recheio, flavor: i.flavor, category: i.category })),
    fin, faltando: camposFaltantes(o), violacoes: violacoesDoPedido(o, cfg, hoje),
    autorizacoesPendentes: o.authorizations.filter((a) => a.status === "PENDENTE").length,
    preReservaVencida: aguardando && !fin.entradaOk && agora.getTime() - o.createdAt.getTime() > cfg.preBookingHours * 3600000,
    pagamentosAbertos: o.payments.filter((p) => !p.isRefund && ["RECEBIDO", "ANALISADO", "AGUARDANDO_BANCO", "DIVERGENTE"].includes(p.state)).length,
  };
}

export const paraMensagem = (v: PedidoView, extra?: { horarioPedidoMin?: number | null }): PedidoMsg => ({
  horarioPedidoMin: extra?.horarioPedidoMin ?? null, confirmada: v.serviceStatus === "CONFIRMADA",
  number: v.number, embalagem: v.packaging, especial: v.specialType, atendente: v.attendantName ?? v.attendant?.nome ?? v.attendantNote ?? null, customerName: v.customerName ?? "—", phone: v.phone ?? "", pickupDate: dataDeIso(v.pickupDate ?? "1970-01-01"), pickupMin: v.pickupMin ?? 0, modality: v.modality,
  keyword: v.keyword, notes: v.notes, totalCents: v.totalCents, fin: v.fin,
  items: v.items.map((i) => ({ kind: i.kind, label: i.label, sizeCm: i.sizeCm, category: i.category, massa: i.massa, recheio: i.recheio, flavor: i.flavor, quantity: i.quantity, fruits: i.fruits, unitPriceCents: i.unitPriceCents, totalCents: i.totalCents })),
});

export async function carregarView(tx: Tx, id: string): Promise<PedidoView> {
  const o = await tx.customOrder.findUnique({ where: { id }, include: incluirTudo });
  if (!o) throw new RegraEncomendaError("NAO_ENCONTRADA", "Encomenda não encontrada.");
  const cfg = await configDeRegras(tx);
  const nomes = await nomesDeUsuarios(tx, [o.attendantId, o.createdById, o.confirmedById]);
  return montarView(o, cfg, dataDoExpediente(), nomes);
}

export async function evento(tx: Tx, orderId: string, action: string, userId: string | null, p?: { before?: unknown; after?: unknown; note?: string | null }) {
  await tx.orderEvent.create({ data: { orderId, action, userId, before: (p?.before ?? undefined) as Prisma.InputJsonValue | undefined, after: (p?.after ?? undefined) as Prisma.InputJsonValue | undefined, note: p?.note ?? null } });
}

// ---------------------------------------------------------------- criar

export type NovaEncomenda = {
  userId: string;
  attendantId: string | null;
  attendantNote?: string | null;
  /** nome de quem pegou a encomenda, digitado (obrigatório ao registrar) */
  attendantName?: string | null;
  itens: EntradaItem[];
  customerName?: string | null;
  phone?: string | null;
  dataIso?: string | null;
  minutos?: number | null;
  modality?: "RETIRADA" | "ENTREGA";
  notes?: string | null;
  originalForm?: string | null;
  aiExtraction?: unknown;
  aiStatus?: string | null;
  informedTotalCents?: number | null;
  historical?: boolean;
  keyword?: string | null;
  forcarRascunho?: boolean;
  attachmentIds?: string[];
  /** só a Administração registra em data bloqueada (ex.: encomendas de Natal) */
  ehAdmin?: boolean;
  embalagem?: string | null;
  /** dona/Administração: patrocínio, parceria, pago direto, item personalizado e qualquer data/horário */
  podeEspecial?: boolean;
  especial?: OrderSpecialType | null;
  /** pago direto à dona: quanto ela recebeu (vazio = tudo) */
  especialPagoCents?: number | null;
  /** a dona já entregou: dá baixa na hora (nome de quem retirou) */
  darBaixa?: string | null;
};

const SO_DONA = "Só a dona ou a Administração registra patrocínio, parceria ou item personalizado.";

/** Dona/Administração registra em qualquer data: o que seria exceção já nasce autorizado (fica no histórico). */
export async function autorizarViolacoes(tx: Tx, orderId: string, userId: string, nota: string) {
  const o = await tx.customOrder.findUnique({ where: { id: orderId }, include: incluirTudo });
  if (!o) return;
  const v = violacoesDoPedido(o, await configDeRegras(tx), dataDoExpediente());
  for (const x of v) await tx.orderAuthorization.create({ data: { orderId, rule: x.regra, justification: nota, requestedById: userId, status: "APROVADA", decidedById: userId, decidedAt: new Date(), decisionNote: nota } });
  if (v.length) await evento(tx, orderId, "AUTORIZACAO_AUTOMATICA", userId, { after: { regras: v.map((x) => x.regra) }, note: nota });
}

export async function criarEncomenda(tx: Tx, p: NovaEncomenda): Promise<{ id: string; number: number; horarioAjustado: { de: number; para: number } | null }> {
  if ((p.especial || p.itens.some((i) => i.kind === "PERSONALIZADO")) && !p.podeEspecial) throw new RegraEncomendaError("SO_DONA", SO_DONA);
  const nomeAtendente = p.attendantName?.trim() ?? "";
  if (nomeAtendente.length < 2 && (!p.historical || (!p.attendantId && !p.attendantNote))) throw new RegraEncomendaError("ATENDENTE", "Escreva o nome do atendente que pegou a encomenda.");
  if (p.attendantId) {
    const u = await tx.user.findFirst({ where: { id: p.attendantId, status: "ATIVO" }, select: { id: true } });
    if (!u) throw new RegraEncomendaError("ATENDENTE", "O funcionário responsável selecionado não está ativo.");
  }
  const cat = await carregarCatalogo(tx);
  const preco = p.itens.length ? calcularItens(cat, p.itens) : { linhas: [], totalCents: 0, erros: [] as string[] };
  const pickupDate = p.dataIso ? dataDeIso(p.dataIso) : null;
  const cfg = await configDeRegras(tx);
  if (p.dataIso && cfg.bloqueadas[p.dataIso] !== undefined && !p.ehAdmin && !p.historical) throw new RegraEncomendaError("DATA_BLOQUEADA", msgDataBloqueada(cfg.bloqueadas[p.dataIso]));
  if (p.dataIso && !p.ehAdmin && !p.historical && (await agendaFechada(tx, p.dataIso))) throw new RegraEncomendaError("AGENDA_FECHADA", msgAgendaFechada(p.dataIso));
  // horário fora da janela vira o limite mais próximo; quem registra é avisado e avisa o cliente
  const aj = pickupDate && !p.historical && !p.podeEspecial ? ajustarHorario(cfg, pickupDate, p.minutos ?? null) : { minutos: p.minutos ?? null, ajustado: false, de: null };
  const base = { customerName: p.customerName?.trim() || null, phone: p.phone || null, pickupDate, pickupMin: aj.minutos };
  const completo = camposFaltantes({ ...base, items: preco.linhas, historical: p.historical, specialType: p.especial }).length === 0 && preco.erros.length === 0;
  const status = !p.forcarRascunho && completo ? "AGUARDANDO_PAGAMENTO" : "RASCUNHO";

  if (p.keyword) {
    const ja = await tx.customOrder.findFirst({ where: { keyword: normalizarPalavraChave(p.keyword) }, select: { number: true } });
    if (ja) throw new RegraEncomendaError("PALAVRA_CHAVE_REPETIDA", `A palavra-chave “${p.keyword}” já pertence à encomenda nº ${ja.number}.`);
  }
  const o = await tx.customOrder.create({
    data: {
      ...base, modality: p.modality ?? "RETIRADA", serviceStatus: status,
      totalCents: preco.totalCents, calculatedCents: preco.totalCents, informedTotalCents: p.informedTotalCents ?? null, depositPercent: cfg.depositPercent,
      notes: p.notes?.trim() || null, originalForm: p.originalForm ?? null, aiExtraction: (p.aiExtraction ?? undefined) as Prisma.InputJsonValue | undefined, aiStatus: p.aiStatus ?? null,
      attendantId: p.attendantId, attendantNote: p.attendantNote ?? null, attendantName: nomeAtendente || null, specialType: p.especial ?? null, packaging: p.embalagem?.trim() || null, createdById: p.userId, historical: p.historical ?? false,
      keyword: p.keyword ? normalizarPalavraChave(p.keyword) : null,
      items: { create: preco.linhas.map((l, i) => ({ kind: l.kind, productName: l.productName, label: l.label, sizeCm: l.sizeCm, category: l.category, massa: l.massa, recheio: l.recheio, flavor: l.flavor, quantity: l.quantity, unitPriceCents: l.unitPriceCents, fruits: l.fruits, addonCents: l.addonCents, totalCents: l.totalCents, sortOrder: i })) },
    },
  });
  if (p.attachmentIds?.length) await tx.orderAttachment.updateMany({ where: { id: { in: p.attachmentIds } }, data: { orderId: o.id } });
  await evento(tx, o.id, "CADASTRADA", p.userId, { after: { status, total: preco.totalCents, atendente: nomeAtendente || p.attendantId, erros: preco.erros }, note: status === "RASCUNHO" ? "Salva como rascunho (faltam dados ou há erro no cardápio)." : null });
  if (aj.ajustado) await evento(tx, o.id, "HORARIO_AJUSTADO", p.userId, { before: { hora: aj.de }, after: { hora: aj.minutos }, note: "Horário fora da janela de retirada: ajustado automaticamente. O atendente deve avisar o cliente." });
  await logAudit(tx, { actorId: p.userId, action: "ENCOMENDA_CRIADA", targetType: "CustomOrder", targetId: o.id, metadata: { numero: o.number, status, especial: p.especial ?? null } });
  if (p.podeEspecial && !p.historical) await autorizarViolacoes(tx, o.id, p.userId, "Registrada pela dona/Administração.");
  if (p.especial && status !== "RASCUNHO") {
    // patrocínio e parceria não cobram o cliente; no pago direto, a dona recebeu (tudo ou parte). Ficam registrados como pagamento confirmado.
    const valor = p.especial === "PAGO_DIRETO_DONA" ? Math.min(p.especialPagoCents ?? preco.totalCents, preco.totalCents) : preco.totalCents;
    const metodo = p.especial === "PATROCINIO" ? "PATROCINIO" : p.especial === "PARCERIA" ? "PARCERIA" : "DIRETO_DONA";
    if (p.especial !== "PAGO_DIRETO_DONA" || valor > 0) {
      const pg = await tx.orderPayment.create({ data: { orderId: o.id, method: metodo, amountCents: valor, state: "CONFIRMADO", confirmedCents: valor, confirmedById: p.userId, confirmedAt: new Date(), receivedById: p.userId, note: p.especial === "PATROCINIO" ? "Patrocínio da dona" : p.especial === "PARCERIA" ? "Parceria da loja" : "Cliente pagou direto à dona" } });
      await evento(tx, o.id, "PAGAMENTO_ESPECIAL", p.userId, { after: { pagamento: pg.id, tipo: p.especial, valor } });
    }
    await confirmarEncomenda(tx, { id: o.id, userId: p.userId, automatica: true });
    if (p.darBaixa?.trim()) await baixaDaDona(tx, { id: o.id, userId: p.userId, quemRetirou: p.darBaixa });
  }
  return { id: o.id, number: o.number, horarioAjustado: aj.ajustado ? { de: aj.de!, para: aj.minutos! } : null };
}

// ---------------------------------------------------------------- duplicidade (nunca mescla sozinha)

export type Candidata = { id: string; number: number; customerName: string | null; pickupDate: string | null; totalCents: number; serviceStatus: string; motivos: string[]; pontos: number };

export async function buscarDuplicidades(tx: Tx, p: { phone?: string | null; customerName?: string | null; dataIso?: string | null; totalCents?: number; keyword?: string | null; ignorarId?: string }): Promise<Candidata[]> {
  const ou: Prisma.CustomOrderWhereInput[] = [];
  if (p.phone) ou.push({ phone: p.phone });
  if (p.keyword) ou.push({ keyword: normalizarPalavraChave(p.keyword) });
  if (p.customerName && p.customerName.trim().length >= 3) ou.push({ customerName: { contains: p.customerName.trim().split(/\s+/)[0], mode: "insensitive" }, ...(p.dataIso ? { pickupDate: dataDeIso(p.dataIso) } : {}) });
  if (ou.length === 0) return [];
  const achados = await tx.customOrder.findMany({ where: { OR: ou, serviceStatus: { not: "CANCELADA" }, ...(p.ignorarId ? { id: { not: p.ignorarId } } : {}) }, orderBy: { createdAt: "desc" }, take: 20 });
  const sem = (t: string | null) => (t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return achados.map((o) => {
    const motivos: string[] = [];
    let pontos = 0;
    if (p.phone && o.phone === p.phone) { motivos.push("mesmo telefone"); pontos += 3; }
    if (p.dataIso && o.pickupDate && isoDe(o.pickupDate) === p.dataIso) { motivos.push("mesma data"); pontos += 2; }
    if (p.totalCents && o.totalCents === p.totalCents) { motivos.push("mesmo valor"); pontos += 1; }
    if (p.customerName && sem(o.customerName).split(" ")[0] === sem(p.customerName).split(" ")[0]) { motivos.push("nome parecido"); pontos += 1; }
    if (p.keyword && o.keyword === normalizarPalavraChave(p.keyword)) { motivos.push("mesma palavra-chave"); pontos += 3; }
    return { id: o.id, number: o.number, customerName: o.customerName, pickupDate: o.pickupDate ? isoDe(o.pickupDate) : null, totalCents: o.totalCents, serviceStatus: o.serviceStatus, motivos, pontos };
  }).filter((c) => c.pontos >= 3 || (c.motivos.includes("mesma data") && c.motivos.includes("nome parecido"))).sort((a, b) => b.pontos - a.pontos);
}

// ---------------------------------------------------------------- editar / remarcar (com histórico antes/depois)

export type EdicaoEncomenda = {
  userId: string; id: string; versaoEsperada: number; justificativa?: string | null;
  customerName?: string | null; phone?: string | null; dataIso?: string | null; minutos?: number | null; notes?: string | null;
  modality?: "RETIRADA" | "ENTREGA"; attendantId?: string | null; attendantName?: string | null; itens?: EntradaItem[]; informedTotalCents?: number | null; deliveryInfo?: unknown;
  ehAdmin?: boolean;
  embalagem?: string | null;
  /** dona/Administração: edita em qualquer data e já autoriza as exceções */
  podeEspecial?: boolean;
};

export async function editarEncomenda(tx: Tx, p: EdicaoEncomenda): Promise<void> {
  if (p.itens?.some((i) => i.kind === "PERSONALIZADO") && !p.podeEspecial) throw new RegraEncomendaError("SO_DONA", SO_DONA);
  const o = await tx.customOrder.findUnique({ where: { id: p.id }, include: incluirTudo });
  if (!o) throw new RegraEncomendaError("NAO_ENCONTRADA", "Encomenda não encontrada.");
  if (o.serviceStatus === "CANCELADA") throw new RegraEncomendaError("CANCELADA", "Encomenda cancelada não pode ser alterada.");
  if (o.fulfillmentStatus === "RETIRADA" || o.fulfillmentStatus === "ENTREGUE") throw new RegraEncomendaError("FINALIZADA", "Encomenda já finalizada não pode ser alterada.");
  if (o.version !== p.versaoEsperada) throw new RegraEncomendaError("CONFLITO", "Outra pessoa alterou esta encomenda enquanto você editava. Recarregue a página para ver a versão mais recente.");
  if (!p.ehAdmin && !o.historical) {
    const atual = o.pickupDate ? isoDe(o.pickupDate) : null;
    for (const iso of new Set([atual, p.dataIso ?? null])) if (iso && (await agendaFechada(tx, iso))) throw new RegraEncomendaError("AGENDA_FECHADA", msgAgendaFechada(iso));
  }
  const confirmada = o.serviceStatus === "CONFIRMADA";
  if (confirmada && (p.justificativa ?? "").trim().length < 3) throw new RegraEncomendaError("JUSTIFICATIVA", "Informe a justificativa da alteração (a encomenda já está confirmada).");

  const antes = { cliente: o.customerName, telefone: o.phone, data: o.pickupDate ? isoDe(o.pickupDate) : null, hora: o.pickupMin, obs: o.notes, modalidade: o.modality, atendente: o.attendantName ?? o.attendantId, total: o.totalCents, itens: o.items.map((i) => i.label) };
  const data: Prisma.CustomOrderUncheckedUpdateInput = { version: { increment: 1 } };
  if (p.customerName !== undefined) data.customerName = p.customerName?.trim() || null;
  if (p.phone !== undefined) data.phone = p.phone || null;
  const cfgEd = await configDeRegras(tx);
  const dataNova = p.dataIso !== undefined ? p.dataIso : o.pickupDate ? isoDe(o.pickupDate) : null;
  if (p.dataIso !== undefined && p.dataIso && p.dataIso !== (o.pickupDate ? isoDe(o.pickupDate) : null) && cfgEd.bloqueadas[p.dataIso] !== undefined && !p.ehAdmin && !o.historical) throw new RegraEncomendaError("DATA_BLOQUEADA", msgDataBloqueada(cfgEd.bloqueadas[p.dataIso]));
  if (p.dataIso !== undefined) data.pickupDate = p.dataIso ? dataDeIso(p.dataIso) : null;
  let ajusteEd: ReturnType<typeof ajustarHorario> = { minutos: null, ajustado: false, de: null };
  if (p.minutos !== undefined || p.dataIso !== undefined) {
    const alvo = p.minutos !== undefined ? p.minutos : o.pickupMin;
    ajusteEd = dataNova && !o.historical && !p.podeEspecial ? ajustarHorario(cfgEd, dataDeIso(dataNova), alvo) : { minutos: alvo, ajustado: false, de: null };
    data.pickupMin = ajusteEd.minutos;
  }
  if (p.notes !== undefined) data.notes = p.notes?.trim() || null;
  if (p.embalagem !== undefined) data.packaging = p.embalagem?.trim() || null;
  if (p.modality !== undefined) data.modality = p.modality;
  if (p.deliveryInfo !== undefined) data.deliveryInfo = p.deliveryInfo as Prisma.InputJsonValue;
  if (p.attendantName !== undefined) {
    const nome = p.attendantName?.trim() ?? "";
    if (nome.length < 2) throw new RegraEncomendaError("ATENDENTE", "O nome do atendente que pegou a encomenda é obrigatório.");
    data.attendantName = nome;
  }
  if (p.attendantId !== undefined) {
    if (!p.attendantId) throw new RegraEncomendaError("ATENDENTE", "O funcionário responsável é obrigatório.");
    data.attendantId = p.attendantId;
    data.attendantNote = null;
  }
  if (p.informedTotalCents !== undefined) data.informedTotalCents = p.informedTotalCents;
  let erros: string[] = [];
  if (p.itens) {
    const cat = await carregarCatalogo(tx);
    const preco = calcularItens(cat, p.itens);
    erros = preco.erros;
    if (erros.length) throw new RegraEncomendaError("ITENS_INVALIDOS", erros[0]);
    await tx.customOrderItem.deleteMany({ where: { orderId: o.id } });
    await tx.customOrderItem.createMany({ data: preco.linhas.map((l, i) => ({ orderId: o.id, kind: l.kind, productName: l.productName, label: l.label, sizeCm: l.sizeCm, category: l.category, massa: l.massa, recheio: l.recheio, flavor: l.flavor, quantity: l.quantity, unitPriceCents: l.unitPriceCents, fruits: l.fruits, addonCents: l.addonCents, totalCents: l.totalCents, sortOrder: i })) });
    data.totalCents = preco.totalCents;
    data.calculatedCents = preco.totalCents;
    // preço autorizado antes deixa de valer: o pedido mudou
    await tx.orderAuthorization.updateMany({ where: { orderId: o.id, rule: "PRECO", status: "APROVADA" }, data: { status: "REJEITADA", decisionNote: "Substituída: o pedido foi alterado." } });
  }
  const r = await tx.customOrder.updateMany({ where: { id: o.id, version: p.versaoEsperada }, data });
  if (r.count === 0) throw new RegraEncomendaError("CONFLITO", "Outra pessoa alterou esta encomenda ao mesmo tempo. Recarregue a página.");

  const novo = await tx.customOrder.findUniqueOrThrow({ where: { id: o.id }, include: incluirTudo });
  // volta a um rascunho se perdeu dado essencial; pré-encomenda completa sai do rascunho
  if (novo.serviceStatus === "RASCUNHO" && camposFaltantes(novo).length === 0) await tx.customOrder.update({ where: { id: o.id }, data: { serviceStatus: "AGUARDANDO_PAGAMENTO" } });
  if (p.podeEspecial) await autorizarViolacoes(tx, o.id, p.userId, "Alterada pela dona/Administração.");
  if (confirmada) {
    const cfg = await configDeRegras(tx);
    const novoAut = await tx.customOrder.findUniqueOrThrow({ where: { id: o.id }, include: incluirTudo });
    const v = violacoesDoPedido(novoAut, cfg, dataDoExpediente()).filter((x) => x.regra !== "PRECO" && x.regra !== "ENTREGA");
    if (v.length) throw new RegraEncomendaError("REGRA_VIOLADA", `${v[0].mensagem} (solicite a autorização antes de alterar uma encomenda confirmada)`);
  }
  const depois = { cliente: novo.customerName, telefone: novo.phone, data: novo.pickupDate ? isoDe(novo.pickupDate) : null, hora: novo.pickupMin, obs: novo.notes, modalidade: novo.modality, atendente: novo.attendantName ?? novo.attendantId, total: novo.totalCents, itens: novo.items.map((i) => i.label) };
  const remarcou = antes.data !== depois.data || antes.hora !== depois.hora;
  await evento(tx, o.id, remarcou ? "REMARCADA" : "ALTERADA", p.userId, { before: antes, after: depois, note: p.justificativa ?? null });
  if (ajusteEd.ajustado) await evento(tx, o.id, "HORARIO_AJUSTADO", p.userId, { before: { hora: ajusteEd.de }, after: { hora: ajusteEd.minutos }, note: "Horário fora da janela de retirada: ajustado automaticamente. O atendente deve avisar o cliente." });
  await logAudit(tx, { actorId: p.userId, action: "ENCOMENDA_ALTERADA", targetType: "CustomOrder", targetId: o.id, metadata: { remarcou } });
}

// ---------------------------------------------------------------- confirmar

export function motivosParaNaoConfirmar(o: PedidoCompleto, cfg: ConfigRegras, hoje: Date, conferiuDisponibilidade: boolean, agora = new Date()): string[] {
  const m: string[] = [];
  const falt = camposFaltantes(o);
  if (falt.length) m.push(`Faltam dados essenciais: ${falt.join(", ")}.`);
  for (const v of violacoesDoPedido(o, cfg, hoje)) m.push(v.mensagem);
  const fin = resumoFinanceiro({ totalCents: o.totalCents, depositPercent: o.depositPercent }, o.payments.map((p) => ({ state: p.state, isRefund: p.isRefund, amountCents: p.amountCents, confirmedCents: p.confirmedCents })));
  if (!fin.entradaOk) m.push(`Entrada mínima de ${o.depositPercent}% ainda não foi confirmada pelo banco.`);
  if (agora.getTime() - o.createdAt.getTime() > cfg.preBookingHours * 3600000 && !conferiuDisponibilidade && !o.historical) m.push("A pré-reserva passou do prazo: confira a disponibilidade da data antes de confirmar.");
  return m;
}

export async function gerarPalavraChave(tx: Tx): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const k = sortearPalavraChave();
    if (!(await tx.customOrder.findFirst({ where: { keyword: normalizarPalavraChave(k) }, select: { id: true } }))) return normalizarPalavraChave(k);
  }
  throw new RegraEncomendaError("PALAVRA_CHAVE", "Não foi possível gerar uma palavra-chave livre.");
}

/** Confirmação em operação única e idempotente: clicar duas vezes (ou falha de rede) não gera segunda palavra-chave. */
export async function confirmarEncomenda(tx: Tx, p: { id: string; userId: string; conferiuDisponibilidade?: boolean; automatica?: boolean }): Promise<{ confirmada: boolean; motivos: string[] }> {
  const o = await tx.customOrder.findUnique({ where: { id: p.id }, include: incluirTudo });
  if (!o) throw new RegraEncomendaError("NAO_ENCONTRADA", "Encomenda não encontrada.");
  if (o.serviceStatus === "CONFIRMADA") return { confirmada: true, motivos: [] };
  if (o.serviceStatus === "CANCELADA") throw new RegraEncomendaError("CANCELADA", "Encomenda cancelada.");
  const cfg = await configDeRegras(tx);
  const motivos = motivosParaNaoConfirmar(o, cfg, dataDoExpediente(), p.conferiuDisponibilidade === true);
  if (motivos.length) {
    if (p.automatica) return { confirmada: false, motivos };
    throw new RegraEncomendaError("NAO_PODE_CONFIRMAR", motivos.join(" "));
  }
  const keyword = o.keyword ?? (await gerarPalavraChave(tx));
  const r = await tx.customOrder.updateMany({ where: { id: o.id, serviceStatus: { in: ["AGUARDANDO_PAGAMENTO", "AGUARDANDO_AUTORIZACAO", "RASCUNHO"] } }, data: { serviceStatus: "CONFIRMADA", confirmedById: p.userId, confirmedAt: new Date(), keyword, version: { increment: 1 } } });
  if (r.count === 0) return { confirmada: true, motivos: [] };
  await evento(tx, o.id, "CONFIRMADA", p.userId, { after: { palavraChave: keyword }, note: p.automatica ? "Confirmada automaticamente ao confirmar a entrada no banco." : null });
  await logAudit(tx, { actorId: p.userId, action: "ENCOMENDA_CONFIRMADA", targetType: "CustomOrder", targetId: o.id });
  return { confirmada: true, motivos: [] };
}

// ---------------------------------------------------------------- cancelar, produção, retirada

export async function cancelarEncomenda(tx: Tx, p: { id: string; userId: string; nivel: NivelEnc; motivo: string }) {
  const o = await tx.customOrder.findUnique({ where: { id: p.id }, include: incluirTudo });
  if (!o) throw new RegraEncomendaError("NAO_ENCONTRADA", "Encomenda não encontrada.");
  if (o.serviceStatus === "CANCELADA") return;
  if (p.motivo.trim().length < 3) throw new RegraEncomendaError("MOTIVO", "Informe o motivo do cancelamento.");
  if (o.fulfillmentStatus === "RETIRADA" || o.fulfillmentStatus === "ENTREGUE") throw new RegraEncomendaError("FINALIZADA", "Encomenda já finalizada.");
  const fin = resumoFinanceiro({ totalCents: o.totalCents, depositPercent: o.depositPercent }, o.payments.map((x) => ({ state: x.state, isRefund: x.isRefund, amountCents: x.amountCents, confirmedCents: x.confirmedCents })));
  if (!podeConferir(p.nivel) && (o.serviceStatus === "CONFIRMADA" || fin.confirmadoCents > 0)) {
    throw new RegraEncomendaError("SO_RESPONSAVEL", "Só a Administração ou o responsável cancela uma encomenda confirmada ou com pagamento. Peça a autorização.");
  }
  await tx.customOrder.update({ where: { id: o.id }, data: { serviceStatus: "CANCELADA", cancelledById: p.userId, cancelledAt: new Date(), cancelReason: p.motivo.trim(), version: { increment: 1 } } });
  await evento(tx, o.id, "CANCELADA", p.userId, { note: p.motivo.trim(), after: { pagoConfirmado: fin.confirmadoCents } });
  await logAudit(tx, { actorId: p.userId, action: "ENCOMENDA_CANCELADA", targetType: "CustomOrder", targetId: o.id });
}

export async function mudarProducao(tx: Tx, p: { id: string; userId: string; status: "AGUARDANDO" | "EM_PRODUCAO" | "PRONTA" }) {
  const o = await tx.customOrder.findUnique({ where: { id: p.id } });
  if (!o) throw new RegraEncomendaError("NAO_ENCONTRADA", "Encomenda não encontrada.");
  if (o.serviceStatus !== "CONFIRMADA") throw new RegraEncomendaError("NAO_CONFIRMADA", "Só encomendas confirmadas entram em produção.");
  if (o.productionStatus === p.status) return;
  await tx.customOrder.update({ where: { id: o.id }, data: { productionStatus: p.status, version: { increment: 1 } } });
  await evento(tx, o.id, "PRODUCAO", p.userId, { before: o.productionStatus, after: p.status });
}

/** Dona/Administração dá baixa sem as travas do balcão (pronta, saldo e palavra-chave): ela responde pela entrega. */
export const baixaDaDona = (tx: Tx, p: { id: string; userId: string; quemRetirou: string }) => registrarRetirada(tx, { ...p, forcar: true });

export async function registrarRetirada(tx: Tx, p: { id: string; userId: string; quemRetirou: string; palavraChave?: string | null; forcar?: boolean }) {
  const o = await tx.customOrder.findUnique({ where: { id: p.id }, include: incluirTudo });
  if (!o) throw new RegraEncomendaError("NAO_ENCONTRADA", "Encomenda não encontrada.");
  if (o.serviceStatus !== "CONFIRMADA") throw new RegraEncomendaError("NAO_CONFIRMADA", "Só encomendas confirmadas podem ser entregues ao cliente.");
  if (o.fulfillmentStatus === "RETIRADA" || o.fulfillmentStatus === "ENTREGUE") return; // idempotente
  if (o.productionStatus !== "PRONTA" && !p.forcar) throw new RegraEncomendaError("NAO_PRONTA", "A encomenda ainda não está marcada como pronta.");
  if (p.quemRetirou.trim().length < 2) throw new RegraEncomendaError("RECEBEDOR", "Informe quem retirou a encomenda.");
  const fin = resumoFinanceiro({ totalCents: o.totalCents, depositPercent: o.depositPercent }, o.payments.map((x) => ({ state: x.state, isRefund: x.isRefund, amountCents: x.amountCents, confirmedCents: x.confirmedCents })));
  const aprovadas = regrasAutorizadas(o);
  if (fin.saldoCents > 0 && !aprovadas.includes("SALDO_RETIRADA") && !p.forcar) {
    throw new RegraEncomendaError("SALDO_PENDENTE", "Há saldo a receber. Registre o pagamento ou solicite autorização da Administração para entregar com saldo.");
  }
  const chaveOk = !!o.keyword && !!p.palavraChave && normalizarPalavraChave(p.palavraChave) === o.keyword;
  if (!chaveOk && !aprovadas.includes("OUTRA") && !p.forcar) {
    throw new RegraEncomendaError("PALAVRA_CHAVE", "A palavra-chave não confere (ou não foi informada). Confira com o cliente ou solicite autorização da Administração.");
  }
  await tx.customOrder.update({ where: { id: o.id }, data: { ...(p.forcar ? { productionStatus: "PRONTA" as const } : {}), fulfillmentStatus: o.modality === "ENTREGA" ? "ENTREGUE" : "RETIRADA", pickedUpBy: p.quemRetirou.trim(), pickedUpAt: new Date(), finalizedById: p.userId, finalizedAt: new Date(), version: { increment: 1 } } });
  await evento(tx, o.id, "FINALIZADA", p.userId, { after: { recebedor: p.quemRetirou.trim(), saldo: fin.saldoCents, palavraChaveConferida: chaveOk, baixaDaDona: p.forcar === true } });
  await logAudit(tx, { actorId: p.userId, action: "ENCOMENDA_FINALIZADA", targetType: "CustomOrder", targetId: o.id });
}

// ---------------------------------------------------------------- autorizações

export async function pedirAutorizacao(tx: Tx, p: { orderId: string; userId: string; rule: OrderAuthRule; justification: string; valueCents?: number | null }) {
  if (p.justification.trim().length < 5) throw new RegraEncomendaError("JUSTIFICATIVA", "Escreva a justificativa da autorização (mínimo de 5 letras).");
  const o = await tx.customOrder.findUnique({ where: { id: p.orderId }, select: { id: true } });
  if (!o) throw new RegraEncomendaError("NAO_ENCONTRADA", "Encomenda não encontrada.");
  const ja = await tx.orderAuthorization.findFirst({ where: { orderId: p.orderId, rule: p.rule, status: "PENDENTE" } });
  if (ja) throw new RegraEncomendaError("JA_PEDIDA", "Já existe um pedido de autorização igual esperando a Administração.");
  const a = await tx.orderAuthorization.create({ data: { orderId: p.orderId, rule: p.rule, justification: p.justification.trim(), valueCents: p.valueCents ?? null, requestedById: p.userId } });
  await tx.customOrder.updateMany({ where: { id: p.orderId, serviceStatus: { in: ["AGUARDANDO_PAGAMENTO"] } }, data: { serviceStatus: "AGUARDANDO_AUTORIZACAO" } });
  await evento(tx, p.orderId, "AUTORIZACAO_PEDIDA", p.userId, { after: { regra: p.rule, valor: p.valueCents ?? null }, note: p.justification.trim() });
  return a.id;
}

export async function decidirAutorizacao(tx: Tx, p: { authId: string; adminId: string; aprovar: boolean; nota?: string | null }) {
  const a = await tx.orderAuthorization.findUnique({ where: { id: p.authId } });
  if (!a) throw new RegraEncomendaError("NAO_ENCONTRADA", "Pedido de autorização não encontrado.");
  if (a.status !== "PENDENTE") throw new RegraEncomendaError("JA_DECIDIDA", "Esse pedido já foi decidido.");
  if (!p.aprovar && (p.nota ?? "").trim().length < 3) throw new RegraEncomendaError("MOTIVO", "Explique por que não autorizou.");
  await tx.orderAuthorization.update({ where: { id: a.id }, data: { status: p.aprovar ? "APROVADA" : "REJEITADA", decidedById: p.adminId, decidedAt: new Date(), decisionNote: p.nota?.trim() || null } });
  if (p.aprovar && a.rule === "PRECO" && a.valueCents !== null) {
    await tx.customOrder.update({ where: { id: a.orderId }, data: { totalCents: a.valueCents, version: { increment: 1 } } });
  }
  const restantes = await tx.orderAuthorization.count({ where: { orderId: a.orderId, status: "PENDENTE" } });
  if (restantes === 0) await tx.customOrder.updateMany({ where: { id: a.orderId, serviceStatus: "AGUARDANDO_AUTORIZACAO" }, data: { serviceStatus: "AGUARDANDO_PAGAMENTO" } });
  await evento(tx, a.orderId, p.aprovar ? "AUTORIZACAO_APROVADA" : "AUTORIZACAO_REJEITADA", p.adminId, { after: { regra: a.rule, valor: a.valueCents }, note: p.nota ?? null });
  await logAudit(tx, { actorId: p.adminId, action: p.aprovar ? "ENCOMENDA_AUTORIZACAO_APROVADA" : "ENCOMENDA_AUTORIZACAO_REJEITADA", targetType: "OrderAuthorization", targetId: a.id, metadata: { regra: a.rule } });
}

export async function registrarContato(tx: Tx, p: { orderId: string; userId: string; template: string; result: string; note?: string | null }) {
  if (!["ENVIADO", "RESPONDEU", "SEM_RESPOSTA", "PROMETEU_PAGAR"].includes(p.result)) throw new RegraEncomendaError("RESULTADO", "Resultado do contato inválido.");
  await tx.orderContact.create({ data: { orderId: p.orderId, userId: p.userId, template: p.template, result: p.result, note: p.note?.trim() || null } });
  await evento(tx, p.orderId, "CONTATO", p.userId, { after: { modelo: p.template, resultado: p.result }, note: p.note ?? null });
}
