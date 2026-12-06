import { Prisma, PrismaClient, type OrderProductKind } from "@prisma/client";
import { dataDoExpediente } from "@/lib/delivery-date";
import { configDeRegras, RegraEncomendaError } from "@/lib/enc-catalogo-db";
import { hashTexto, resumoDeProducao, textoCronograma, textoResumoProducao } from "@/lib/enc-mensagens";
import { incluirTudo, montarView, nomesDeUsuarios, paraMensagem, type PedidoView } from "@/lib/enc-pedidos";
import { normalizarPalavraChave } from "@/lib/enc-palavra-chave";
import { dataDeIso, isoDe, somarDias } from "@/lib/enc-tempo";
import type { SituacaoPagamento } from "@/lib/enc-financeiro";

type Tx = PrismaClient | Prisma.TransactionClient;

export type FiltroEncomendas = {
  de?: string; ate?: string; q?: string;
  situacao?: string; atendenteId?: string; pagamento?: SituacaoPagamento; producao?: string; finalizacao?: string; produto?: OrderProductKind;
  incluirCanceladas?: boolean; semData?: boolean; limite?: number;
};

export async function listarEncomendas(tx: Tx, f: FiltroEncomendas): Promise<PedidoView[]> {
  const where: Prisma.CustomOrderWhereInput = {};
  if (f.de || f.ate) where.pickupDate = { ...(f.de ? { gte: dataDeIso(f.de) } : {}), ...(f.ate ? { lte: dataDeIso(f.ate) } : {}) };
  if (f.situacao) where.serviceStatus = f.situacao as any;
  else if (!f.incluirCanceladas) where.serviceStatus = { not: "CANCELADA" };
  if (f.atendenteId) where.attendantId = f.atendenteId;
  if (f.producao) where.productionStatus = f.producao as any;
  if (f.finalizacao) where.fulfillmentStatus = f.finalizacao as any;
  if (f.produto) where.items = { some: { kind: f.produto } };
  if (f.q?.trim()) {
    const q = f.q.trim();
    const digitos = q.replace(/\D/g, "");
    where.OR = [
      { customerName: { contains: q, mode: "insensitive" } },
      { keyword: { contains: normalizarPalavraChave(q) } },
      ...(digitos.length >= 3 ? [{ phone: { contains: digitos } }] : []),
      ...(/^\d{1,7}$/.test(q) ? [{ number: Number(q) }] : []),
    ];
  }
  const os = await tx.customOrder.findMany({ where, include: incluirTudo, orderBy: [{ pickupDate: "asc" }, { pickupMin: "asc" }, { number: "asc" }], take: f.limite ?? 500 });
  const cfg = await configDeRegras(tx);
  const hoje = dataDoExpediente();
  const nomes = await nomesDeUsuarios(tx, os.flatMap((o) => [o.attendantId, o.createdById, o.confirmedById]));
  let views = os.map((o) => montarView(o, cfg, hoje, nomes));
  if (f.pagamento) views = views.filter((v) => v.fin.situacao === f.pagamento);
  return views;
}

// ---------------------------------------------------------------- cronograma e produção

export async function cronogramaDoDia(tx: Tx, dataIso: string) {
  const data = dataDeIso(dataIso);
  const dia = await listarEncomendas(tx, { de: dataIso, ate: dataIso, incluirCanceladas: false });
  const confirmadas = dia.filter((v) => v.serviceStatus === "CONFIRMADA");
  // só entra no cronograma o que está realmente liberado para produzir (sem regra pendente de autorização)
  const liberadas = confirmadas.filter((v) => v.violacoes.length === 0 || v.historical);
  const texto = textoCronograma(data, liberadas.map((x) => paraMensagem(x)));
  const hash = hashTexto(texto);
  const ultima = await tx.orderSchedule.findFirst({ where: { date: data }, orderBy: { version: "desc" } });
  const nomes = await nomesDeUsuarios(tx, [ultima?.generatedById]);
  return {
    data: dataIso, texto, hash, confirmadas: liberadas.length,
    bloqueadas: confirmadas.filter((v) => !liberadas.includes(v)).map((v) => ({ id: v.id, number: v.number, customerName: v.customerName })),
    pendentes: dia.filter((v) => v.serviceStatus !== "CONFIRMADA"),
    ultimaCopia: ultima ? { versao: ultima.version, em: ultima.generatedAt.toISOString(), por: nomes.get(ultima.generatedById) ?? "—", hash: ultima.textHash } : null,
    desatualizado: !!ultima && ultima.textHash !== hash,
  };
}

/** Registra que o cronograma foi copiado/compartilhado (versão, data e usuário). Copiar não quer dizer enviado. */
export async function registrarCopiaCronograma(tx: Tx, dataIso: string, userId: string) {
  const c = await cronogramaDoDia(tx, dataIso);
  const data = dataDeIso(dataIso);
  const ultima = await tx.orderSchedule.findFirst({ where: { date: data }, orderBy: { version: "desc" } });
  if (ultima && ultima.textHash === c.hash) return { versao: ultima.version, nova: false, texto: c.texto };
  const v = await tx.orderSchedule.create({ data: { date: data, version: (ultima?.version ?? 0) + 1, textHash: c.hash, orderCount: c.confirmadas, generatedById: userId } });
  return { versao: v.version, nova: true, texto: c.texto };
}

export async function producaoDoDia(tx: Tx, dataIso: string) {
  const dia = await listarEncomendas(tx, { de: dataIso, ate: dataIso });
  const conf = dia.filter((v) => v.serviceStatus === "CONFIRMADA");
  const resumo = resumoDeProducao(conf.map((x) => paraMensagem(x)));
  return { data: dataIso, resumo, texto: textoResumoProducao(dataDeIso(dataIso), resumo), pedidos: conf.length };
}

// ---------------------------------------------------------------- pendências do módulo

export type Prioridade = "ALTA" | "MEDIA" | "BAIXA";
export type PendenciaEnc = { chave: string; tipo: string; prioridade: Prioridade; titulo: string; detalhe: string; href: string; data: string | null; atendente: string | null };

export async function pendenciasEncomendas(tx: Tx, hojeEntrada?: Date): Promise<PendenciaEnc[]> {
  const hoje = hojeEntrada ?? dataDoExpediente();
  const amanha = somarDias(hoje, 1);
  const hIso = isoDe(hoje), aIso = isoDe(amanha);
  const abertas = await tx.customOrder.findMany({
    where: { serviceStatus: { not: "CANCELADA" }, OR: [{ fulfillmentStatus: { in: ["AGUARDANDO_RETIRADA", "AGUARDANDO_ENTREGA_AUTORIZADA", "EM_ENTREGA"] } }] },
    include: incluirTudo, orderBy: [{ pickupDate: "asc" }, { pickupMin: "asc" }],
  });
  const cfg = await configDeRegras(tx);
  const nomes = await nomesDeUsuarios(tx, abertas.map((o) => o.attendantId));
  const ids = abertas.map((o) => o.id);
  const avisos = ids.length ? await tx.orderContact.findMany({ where: { orderId: { in: ids }, template: { in: ["registro", "producao"] } }, select: { orderId: true, template: true, at: true } }) : [];
  const ajustes = ids.length ? await tx.orderEvent.findMany({ where: { orderId: { in: ids }, action: "HORARIO_AJUSTADO" }, select: { orderId: true, at: true } }) : [];
  const ultimo = (lista: { orderId: string; at: Date }[], id: string) => lista.filter((x) => x.orderId === id).reduce<number>((m, x) => Math.max(m, x.at.getTime()), 0);
  const out: PendenciaEnc[] = [];
  const add = (p: PendenciaEnc) => out.push(p);
  for (const o of abertas) {
    const v = montarView(o, cfg, hoje, nomes);
    const d = v.pickupDate;
    const urgente = d !== null && d <= aIso;
    const base = { data: d, atendente: v.attendant?.nome ?? null, href: `/encomendas/${o.id}` };
    const quem = `${v.customerName ?? "Cliente sem nome"} — nº ${v.number}`;
    if (v.serviceStatus === "RASCUNHO") add({ ...base, chave: `${o.id}:rascunho`, tipo: "RASCUNHO", prioridade: urgente ? "ALTA" : "MEDIA", titulo: `Rascunho incompleto: ${quem}`, detalhe: v.faltando.length ? `Falta: ${v.faltando.join(", ")}.` : "Há erro nos itens do cardápio." });
    if (v.serviceStatus !== "RASCUNHO" && !v.historical) {
      const aviCli = avisos.filter((x) => x.template === "registro");
      const aviProd = avisos.filter((x) => x.template === "producao");
      if (ultimo(aviProd, o.id) === 0) add({ ...base, chave: `${o.id}:producao`, tipo: "AVISAR_PRODUCAO", prioridade: urgente ? "ALTA" : "MEDIA", titulo: `Avisar a produção: ${quem}`, detalhe: "A produção ainda não foi avisada desta encomenda. Abra a encomenda, copie o aviso e marque “Produção avisada”." });
      const ult = ultimo(aviCli, o.id);
      if (ult === 0) add({ ...base, chave: `${o.id}:cliente`, tipo: "AVISAR_CLIENTE", prioridade: urgente ? "ALTA" : "MEDIA", titulo: `Avisar o cliente do registro: ${quem}`, detalhe: "O cliente ainda não recebeu a mensagem de registro (com o que está pendente)." });
      else if (ultimo(ajustes, o.id) > ult) add({ ...base, chave: `${o.id}:horario`, tipo: "AVISAR_HORARIO", prioridade: "ALTA", titulo: `Avisar o cliente que o horário foi ajustado: ${quem}`, detalhe: "O horário pedido estava fora da janela de retirada e foi ajustado. O cliente precisa saber." });
    }
    if (v.autorizacoesPendentes > 0) add({ ...base, chave: `${o.id}:autorizacao`, tipo: "AUTORIZACAO", prioridade: urgente ? "ALTA" : "MEDIA", titulo: `Autorização esperando a Administração: ${quem}`, detalhe: "Uma exceção foi solicitada para esta encomenda." });
    if (v.serviceStatus === "AGUARDANDO_PAGAMENTO" || v.serviceStatus === "AGUARDANDO_AUTORIZACAO") {
      if (v.pagamentosAbertos > 0) {
        add({ ...base, chave: `${o.id}:conferir`, tipo: "CONFERENCIA", prioridade: urgente ? "ALTA" : "MEDIA", titulo: `Comprovante aguardando conferência: ${quem}`, detalhe: "Não cobre o cliente de novo: o comprovante já está em conferência interna." });
      } else if (!v.fin.entradaOk) {
        add({ ...base, chave: `${o.id}:entrada`, tipo: "ENTRADA", prioridade: urgente ? "ALTA" : "MEDIA", titulo: `Cobrar o cliente${d === hIso ? " (retira HOJE)" : d === aIso ? " (retira AMANHÃ)" : ""}: ${quem}`, detalhe: `Falta a entrada de ${(v.fin.entradaFaltanteCents / 100).toFixed(2).replace(".", ",")} (ou o valor total, a critério do cliente). Envie a cobrança. Se o cliente não quiser mais, marque “Cliente desistiu”.` });
      }
      if (d === hIso) add({ ...base, chave: `${o.id}:hoje`, tipo: "HOJE_NAO_CONFIRMADA", prioridade: "ALTA", titulo: `Encomenda de HOJE não confirmada: ${quem}`, detalhe: "Confirme ou fale com o cliente agora." });
      else if (d === aIso) add({ ...base, chave: `${o.id}:amanha`, tipo: "AMANHA_NAO_CONFIRMADA", prioridade: "ALTA", titulo: `Encomenda de AMANHÃ não confirmada: ${quem}`, detalhe: "Ainda não está no cronograma." });
      if (v.preReservaVencida) add({ ...base, chave: `${o.id}:vencida`, tipo: "PRE_RESERVA", prioridade: "MEDIA", titulo: `Pré-reserva vencida: ${quem}`, detalhe: `Passou de ${cfg.preBookingHours} horas sem a entrada confirmada.` });
    }
    if (v.serviceStatus === "CONFIRMADA") {
      if (d !== null && d < hIso && !v.historical) add({ ...base, chave: `${o.id}:atrasada`, tipo: "ATRASADA", prioridade: "ALTA", titulo: `Encomenda atrasada (data ${d.split("-").reverse().join("/")}): ${quem}`, detalhe: "Não foi registrada a retirada. Confira com o cliente." });
      else if (d === hIso) add({ ...base, chave: `${o.id}:retirada`, tipo: "RETIRADA", prioridade: "MEDIA", titulo: `Retirada de hoje pendente: ${quem}`, detalhe: v.productionStatus === "PRONTA" ? "Pronta, aguardando o cliente." : "Ainda não está marcada como pronta." });
      if (v.fin.saldoCents > 0 && urgente) add({ ...base, chave: `${o.id}:saldo`, tipo: "SALDO", prioridade: "MEDIA", titulo: `Saldo a receber: ${quem}`, detalhe: `Falta cobrar ${(v.fin.saldoCents / 100).toFixed(2).replace(".", ",")}.` });
    }
    if (v.historical && v.violacoes.length) add({ ...base, chave: `${o.id}:revisao`, tipo: "REVISAO_HISTORICA", prioridade: "BAIXA", titulo: `Encomenda importada para conferir: ${quem}`, detalhe: v.violacoes[0].mensagem });
  }
  // comprovantes sem encomenda
  const soltos = await tx.orderPayment.findMany({ where: { orderId: null, state: { not: "REJEITADO" }, isRefund: false }, orderBy: { createdAt: "asc" } });
  for (const s of soltos) out.push({ chave: `${s.id}:solto`, tipo: "NAO_IDENTIFICADO", prioridade: "ALTA", titulo: "Comprovante não identificado", detalhe: `Recebido ${s.createdAt.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}${s.senderPhone ? ` do telefone ${s.senderPhone}` : ""}. Vincule à encomenda correta.`, href: "/encomendas/comprovantes", data: null, atendente: null });
  // cronograma desatualizado (hoje e amanhã)
  for (const iso of [hIso, aIso]) {
    const c = await cronogramaDoDia(tx, iso);
    if (c.desatualizado) out.push({ chave: `cron:${iso}`, tipo: "CRONOGRAMA", prioridade: "MEDIA", titulo: `Cronograma de ${iso.split("-").reverse().join("/")} desatualizado`, detalhe: "Uma encomenda mudou depois que o cronograma foi copiado. Gere e envie de novo.", href: `/encomendas/cronograma?data=${iso}`, data: iso, atendente: null });
  }
  // lista das encomendas do dia seguinte (agenda fechada ao abrir o caixa) que ainda não foi enviada a todos os destinatários
  const [fechamentos, destinatarios] = await Promise.all([
    tx.orderAgendaClosure.findMany({ where: { date: { gte: hoje } }, include: { sends: { select: { recipientId: true } } }, orderBy: { date: "asc" } }),
    tx.orderDayRecipient.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { sortOrder: "asc" } }),
  ]);
  for (const f of fechamentos) {
    const faltam = destinatarios.filter((r) => !f.sends.some((x) => x.recipientId === r.id));
    if (faltam.length === 0) continue;
    const iso = isoDe(f.date);
    out.push({ chave: `lista:${iso}`, tipo: "ENVIAR_LISTA_DO_DIA", prioridade: "ALTA", titulo: `Enviar a lista de encomendas de ${iso.split("-").reverse().join("/")} para ${faltam.map((r) => r.name).join(" e ")}`, detalhe: `A agenda desse dia foi fechada na abertura do caixa (${f.closedByName}). Abra a lista, envie pelo WhatsApp e marque como enviada.`, href: "/delivery/encomendas-amanha", data: iso, atendente: f.closedByName });
  }
  const peso = { ALTA: 0, MEDIA: 1, BAIXA: 2 } as const;
  return out.sort((a, b) => peso[a.prioridade] - peso[b.prioridade] || (a.data ?? "9").localeCompare(b.data ?? "9"));
}

export async function buscarParaRetirada(tx: Tx, q: string) {
  if (q.trim().length < 2) throw new RegraEncomendaError("BUSCA", "Digite ao menos 2 letras ou números.");
  const lista = await listarEncomendas(tx, { q, limite: 30 });
  const hoje = dataDoExpediente().getTime();
  const dist = (v: PedidoView) => (v.pickupDate ? Math.abs(dataDeIso(v.pickupDate).getTime() - hoje) : Number.MAX_SAFE_INTEGER);
  return lista.filter((v) => v.serviceStatus !== "RASCUNHO").sort((a, b) => dist(a) - dist(b));
}
