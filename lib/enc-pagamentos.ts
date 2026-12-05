import { createHash } from "crypto";
import { Prisma, PrismaClient, type OrderPaymentMethod } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraEncomendaError } from "@/lib/enc-catalogo-db";
import { resumoFinanceiro } from "@/lib/enc-financeiro";
import { confirmarEncomenda, evento, incluirTudo, podeConferir, type NivelEnc } from "@/lib/enc-pedidos";
import { detectarImagem } from "@/lib/storage";
import { isoDe } from "@/lib/enc-tempo";

type Tx = PrismaClient | Prisma.TransactionClient;

export const TAMANHO_MAX_ANEXO = 4 * 1024 * 1024;

export function detectarArquivo(buf: Buffer): "image/jpeg" | "image/png" | "image/webp" | "application/pdf" | null {
  const img = detectarImagem(buf);
  if (img) return img;
  if (buf.length > 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  return null;
}

export async function salvarAnexo(tx: Tx, p: { kind: "FORMULARIO" | "COMPROVANTE" | "OUTRO"; data: Buffer; userId: string; orderId?: string | null }) {
  if (p.data.length === 0) throw new RegraEncomendaError("ARQUIVO", "Arquivo vazio.");
  if (p.data.length > TAMANHO_MAX_ANEXO) throw new RegraEncomendaError("ARQUIVO", "Arquivo grande demais (máximo de 4 MB).");
  const mime = detectarArquivo(p.data);
  if (!mime) throw new RegraEncomendaError("ARQUIVO", "Envie uma foto (JPEG, PNG, WebP) ou um PDF.");
  const a = await tx.orderAttachment.create({
    data: { kind: p.kind, mimeType: mime, sizeBytes: p.data.length, sha256: createHash("sha256").update(p.data).digest("hex"), data: p.data, uploadedById: p.userId, orderId: p.orderId ?? null },
    select: { id: true, mimeType: true, sha256: true },
  });
  return a;
}

// ---------------------------------------------------------------- procurar a encomenda de um comprovante

export type CandidataComprovante = { id: string; number: number; customerName: string | null; pickupDate: string | null; totalCents: number; entradaFaltanteCents: number; saldoCents: number; serviceStatus: string; motivos: string[]; pontos: number };

const sem = (t: string | null | undefined) => (t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export async function candidatasDoComprovante(tx: Tx, p: { phone?: string | null; payerName?: string | null; amountCents?: number | null; busca?: string | null }): Promise<CandidataComprovante[]> {
  const ou: Prisma.CustomOrderWhereInput[] = [];
  if (p.phone) ou.push({ phone: p.phone });
  if (p.payerName && sem(p.payerName).length >= 3) ou.push({ customerName: { contains: sem(p.payerName).split(" ")[0], mode: "insensitive" } });
  if (p.busca && p.busca.trim().length >= 2) {
    const b = p.busca.trim();
    const n = /^\d+$/.test(b) ? Number(b) : null;
    ou.push({ customerName: { contains: b, mode: "insensitive" } }, { phone: { contains: b.replace(/\D/g, "") || "x" } });
    if (n !== null && n < 1000000) ou.push({ number: n });
  }
  // pedidos esperando pagamento com a entrada exatamente igual ao valor do comprovante
  const pedidosAbertos = await tx.customOrder.findMany({ where: { serviceStatus: { in: ["AGUARDANDO_PAGAMENTO", "AGUARDANDO_AUTORIZACAO", "RASCUNHO"] } }, include: incluirTudo, take: 300, orderBy: { createdAt: "desc" } });
  const achados = ou.length ? await tx.customOrder.findMany({ where: { OR: ou, serviceStatus: { not: "CANCELADA" } }, include: incluirTudo, take: 30, orderBy: { createdAt: "desc" } }) : [];
  const mapa = new Map(achados.map((o) => [o.id, o]));
  if (p.amountCents) for (const o of pedidosAbertos) mapa.set(o.id, mapa.get(o.id) ?? o);
  const out: CandidataComprovante[] = [];
  for (const o of mapa.values()) {
    const fin = resumoFinanceiro({ totalCents: o.totalCents, depositPercent: o.depositPercent }, o.payments.map((x) => ({ state: x.state, isRefund: x.isRefund, amountCents: x.amountCents, confirmedCents: x.confirmedCents })));
    const motivos: string[] = [];
    let pontos = 0;
    if (p.phone && o.phone === p.phone) { motivos.push("mesmo telefone"); pontos += 4; }
    if (p.payerName && sem(o.customerName).split(" ")[0] && sem(o.customerName).split(" ")[0] === sem(p.payerName).split(" ")[0]) { motivos.push("nome do pagador parecido"); pontos += 2; }
    if (p.amountCents && (p.amountCents === fin.entradaFaltanteCents || p.amountCents === fin.entradaMinimaCents)) { motivos.push("valor igual à entrada"); pontos += 2; }
    else if (p.amountCents && p.amountCents === fin.saldoCents && fin.saldoCents > 0) { motivos.push("valor igual ao saldo"); pontos += 2; }
    if (fin.saldoCents > 0) { motivos.push("tem valor a receber"); pontos += 1; }
    if (p.busca && motivos.length === 0) { motivos.push("encontrada na busca"); pontos += 1; }
    if (pontos >= 2 || p.busca) out.push({ id: o.id, number: o.number, customerName: o.customerName, pickupDate: o.pickupDate ? isoDe(o.pickupDate) : null, totalCents: o.totalCents, entradaFaltanteCents: fin.entradaFaltanteCents, saldoCents: fin.saldoCents, serviceStatus: o.serviceStatus, motivos, pontos });
  }
  return out.sort((a, b) => b.pontos - a.pontos).slice(0, 10);
}

// ---------------------------------------------------------------- comprovante recebido

export type DadosComprovante = {
  amountCents?: number | null; payerName?: string | null; beneficiary?: string | null; bank?: string | null; pixKey?: string | null; transactionId?: string | null; paidAt?: Date | null; scheduled?: boolean; note?: string | null;
};

async function exigirSemDuplicidade(tx: Tx, p: { sha256?: string; transactionId?: string | null; ignorarPaymentId?: string }) {
  if (p.sha256) {
    const ja = await tx.orderPayment.findFirst({ where: { attachment: { sha256: p.sha256 }, state: { not: "REJEITADO" }, ...(p.ignorarPaymentId ? { id: { not: p.ignorarPaymentId } } : {}) }, include: { order: { select: { number: true } } } });
    if (ja) throw new RegraEncomendaError("COMPROVANTE_DUPLICADO", `Esse comprovante (o mesmo arquivo) já foi registrado${ja.order ? ` na encomenda nº ${ja.order.number}` : " e está na fila de comprovantes não identificados"}.`);
  }
  if (p.transactionId?.trim()) {
    const ja = await tx.orderPayment.findFirst({ where: { transactionId: p.transactionId.trim(), state: { not: "REJEITADO" }, ...(p.ignorarPaymentId ? { id: { not: p.ignorarPaymentId } } : {}) }, include: { order: { select: { number: true } } } });
    if (ja) throw new RegraEncomendaError("COMPROVANTE_DUPLICADO", `Já existe um pagamento com esse identificador de transação${ja.order ? ` (encomenda nº ${ja.order.number})` : ""}.`);
  }
}

/** "Recebi um comprovante": guarda o original ANTES de qualquer leitura, nunca descarta, e procura a encomenda. */
export async function receberComprovante(tx: Tx, p: { userId: string; arquivo: Buffer; phone?: string | null; orderId?: string | null; dados?: DadosComprovante; aiRead?: unknown; method?: OrderPaymentMethod }) {
  const anexo = await salvarAnexo(tx, { kind: "COMPROVANTE", data: p.arquivo, userId: p.userId, orderId: p.orderId ?? null });
  await exigirSemDuplicidade(tx, { sha256: anexo.sha256, transactionId: p.dados?.transactionId });
  const d = p.dados ?? {};
  const pay = await tx.orderPayment.create({
    data: {
      orderId: p.orderId ?? null, method: p.method ?? "PIX", amountCents: d.amountCents ?? 0, attachmentId: anexo.id, senderPhone: p.phone ?? null,
      payerName: d.payerName ?? null, beneficiary: d.beneficiary ?? null, bank: d.bank ?? null, pixKey: d.pixKey ?? null, transactionId: d.transactionId?.trim() || null, paidAt: d.paidAt ?? null,
      scheduled: d.scheduled ?? false, aiRead: (p.aiRead ?? undefined) as Prisma.InputJsonValue | undefined, note: d.note ?? null, receivedById: p.userId,
    },
  });
  if (p.orderId) await evento(tx, p.orderId, "COMPROVANTE_RECEBIDO", p.userId, { after: { pagamento: pay.id, valor: pay.amountCents } });
  await logAudit(tx, { actorId: p.userId, action: "ENCOMENDA_COMPROVANTE_RECEBIDO", targetType: "OrderPayment", targetId: pay.id, metadata: { orderId: p.orderId ?? null } });
  const candidatas = p.orderId ? [] : await candidatasDoComprovante(tx, { phone: p.phone, payerName: d.payerName, amountCents: d.amountCents });
  return { paymentId: pay.id, candidatas };
}

export async function vincularComprovante(tx: Tx, p: { paymentId: string; orderId: string; userId: string }) {
  const pay = await tx.orderPayment.findUnique({ where: { id: p.paymentId } });
  if (!pay) throw new RegraEncomendaError("NAO_ENCONTRADO", "Comprovante não encontrado.");
  if (pay.orderId === p.orderId) return;
  if (pay.orderId) throw new RegraEncomendaError("JA_VINCULADO", "Esse comprovante já está ligado a outra encomenda. Peça à Administração para corrigir.");
  if (pay.state === "CONFIRMADO") throw new RegraEncomendaError("JA_CONFIRMADO", "Pagamento já confirmado.");
  const o = await tx.customOrder.findUnique({ where: { id: p.orderId }, select: { id: true, serviceStatus: true } });
  if (!o) throw new RegraEncomendaError("NAO_ENCONTRADA", "Encomenda não encontrada.");
  if (o.serviceStatus === "CANCELADA") throw new RegraEncomendaError("CANCELADA", "Essa encomenda foi cancelada.");
  await tx.orderPayment.update({ where: { id: pay.id }, data: { orderId: o.id } });
  if (pay.attachmentId) await tx.orderAttachment.update({ where: { id: pay.attachmentId }, data: { orderId: o.id } });
  await evento(tx, o.id, "COMPROVANTE_VINCULADO", p.userId, { after: { pagamento: pay.id, valor: pay.amountCents } });
}

export async function editarComprovante(tx: Tx, p: { paymentId: string; userId: string; dados: DadosComprovante & { method?: OrderPaymentMethod } }) {
  const pay = await tx.orderPayment.findUnique({ where: { id: p.paymentId } });
  if (!pay) throw new RegraEncomendaError("NAO_ENCONTRADO", "Comprovante não encontrado.");
  if (pay.state === "CONFIRMADO" || pay.state === "REJEITADO") throw new RegraEncomendaError("TRAVADO", "Pagamento já decidido: não pode mais ser editado.");
  const d = p.dados;
  if (d.transactionId) await exigirSemDuplicidade(tx, { transactionId: d.transactionId, ignorarPaymentId: pay.id });
  const antes = { valor: pay.amountCents, pagador: pay.payerName, transacao: pay.transactionId };
  await tx.orderPayment.update({
    where: { id: pay.id },
    data: {
      ...(d.amountCents != null ? { amountCents: d.amountCents } : {}), ...(d.payerName !== undefined ? { payerName: d.payerName } : {}), ...(d.beneficiary !== undefined ? { beneficiary: d.beneficiary } : {}),
      ...(d.bank !== undefined ? { bank: d.bank } : {}), ...(d.pixKey !== undefined ? { pixKey: d.pixKey } : {}), ...(d.transactionId !== undefined ? { transactionId: d.transactionId?.trim() || null } : {}),
      ...(d.paidAt !== undefined ? { paidAt: d.paidAt } : {}), ...(d.scheduled !== undefined ? { scheduled: d.scheduled } : {}), ...(d.method ? { method: d.method } : {}), ...(d.note !== undefined ? { note: d.note } : {}),
    },
  });
  if (pay.orderId) await evento(tx, pay.orderId, "COMPROVANTE_EDITADO", p.userId, { before: antes, after: { valor: d.amountCents ?? pay.amountCents, pagador: d.payerName ?? pay.payerName, transacao: d.transactionId ?? pay.transactionId } });
}

/** Pagamento sem comprovante digital: dinheiro entra confirmado (quem recebeu fica registrado); cartão fica para conferência. */
export async function registrarPagamentoManual(tx: Tx, p: { orderId: string; userId: string; method: OrderPaymentMethod; amountCents: number; note?: string | null; attachmentId?: string | null }) {
  if (!Number.isInteger(p.amountCents) || p.amountCents <= 0) throw new RegraEncomendaError("VALOR", "Informe um valor maior que zero.");
  const o = await tx.customOrder.findUnique({ where: { id: p.orderId }, select: { id: true, serviceStatus: true } });
  if (!o) throw new RegraEncomendaError("NAO_ENCONTRADA", "Encomenda não encontrada.");
  if (o.serviceStatus === "CANCELADA") throw new RegraEncomendaError("CANCELADA", "Essa encomenda foi cancelada.");
  const dinheiro = p.method === "DINHEIRO";
  const pay = await tx.orderPayment.create({
    data: { orderId: o.id, method: p.method, amountCents: p.amountCents, state: dinheiro ? "CONFIRMADO" : "RECEBIDO", confirmedCents: dinheiro ? p.amountCents : null, confirmedById: dinheiro ? p.userId : null, confirmedAt: dinheiro ? new Date() : null, receivedById: p.userId, note: p.note ?? null, attachmentId: p.attachmentId ?? null },
  });
  await evento(tx, o.id, dinheiro ? "PAGAMENTO_DINHEIRO" : "PAGAMENTO_REGISTRADO", p.userId, { after: { pagamento: pay.id, metodo: p.method, valor: p.amountCents }, note: p.note ?? null });
  const conf = dinheiro ? await confirmarEncomenda(tx, { id: o.id, userId: p.userId, automatica: true }) : null;
  return { paymentId: pay.id, encomendaConfirmada: conf?.confirmada ?? false };
}

export type DecisaoPagamento = "ANALISADO" | "AGUARDANDO_BANCO" | "DIVERGENTE" | "CONFIRMAR" | "REJEITAR";

/** Conferência do comprovante. Só quem tem permissão de conferir confirma o crédito; ler o comprovante nunca confirma sozinho. */
export async function conferirPagamento(tx: Tx, p: { paymentId: string; userId: string; nivel: NivelEnc; decisao: DecisaoPagamento; valorCreditadoCents?: number | null; nota?: string | null }) {
  const pay = await tx.orderPayment.findUnique({ where: { id: p.paymentId } });
  if (!pay) throw new RegraEncomendaError("NAO_ENCONTRADO", "Pagamento não encontrado.");
  if (pay.state === "CONFIRMADO" && p.decisao === "CONFIRMAR") return { encomendaConfirmada: false, jaConfirmado: true };
  if (pay.state === "CONFIRMADO" || pay.state === "REJEITADO") throw new RegraEncomendaError("TRAVADO", "Esse pagamento já foi decidido.");
  const nota = p.nota?.trim() || null;
  let encomendaConfirmada = false;

  if (p.decisao === "CONFIRMAR" || p.decisao === "REJEITAR") {
    if (!podeConferir(p.nivel)) throw new RegraEncomendaError("SEM_PERMISSAO", "Só a Administração ou o responsável confere o crédito no banco.");
  }
  if (p.decisao === "CONFIRMAR") {
    if (!pay.orderId) throw new RegraEncomendaError("SEM_ENCOMENDA", "Vincule o comprovante a uma encomenda antes de confirmar.");
    if (pay.scheduled) throw new RegraEncomendaError("AGENDADO", "Esse comprovante é de um Pix AGENDADO: só confirme depois que o dinheiro cair na conta (use “Aguardando banco” por enquanto).");
    const valor = p.valorCreditadoCents ?? pay.amountCents;
    if (!Number.isInteger(valor) || valor <= 0) throw new RegraEncomendaError("VALOR", "Informe o valor que caiu na conta.");
    await tx.orderPayment.update({ where: { id: pay.id }, data: { state: "CONFIRMADO", confirmedCents: valor, confirmedById: p.userId, confirmedAt: new Date(), note: nota ?? pay.note } });
    await evento(tx, pay.orderId, "PAGAMENTO_CONFIRMADO", p.userId, { after: { pagamento: pay.id, valorCreditado: valor, valorInformado: pay.amountCents }, note: nota });
    const o = await tx.customOrder.findUniqueOrThrow({ where: { id: pay.orderId }, include: incluirTudo });
    const fin = resumoFinanceiro({ totalCents: o.totalCents, depositPercent: o.depositPercent }, o.payments.map((x) => ({ state: x.state, isRefund: x.isRefund, amountCents: x.amountCents, confirmedCents: x.confirmedCents })));
    if (fin.excessoCents > 0) await evento(tx, o.id, "PAGAMENTO_EXCESSO", p.userId, { after: { excessoCents: fin.excessoCents } });
    if (valor !== pay.amountCents) await evento(tx, o.id, "PAGAMENTO_VALOR_DIFERENTE", p.userId, { after: { informado: pay.amountCents, creditado: valor } });
    const c = await confirmarEncomenda(tx, { id: o.id, userId: p.userId, automatica: true });
    encomendaConfirmada = c.confirmada;
  } else {
    if (p.decisao === "REJEITAR" && !nota) throw new RegraEncomendaError("MOTIVO", "Explique por que o comprovante foi rejeitado.");
    if (p.decisao === "DIVERGENTE" && !nota) throw new RegraEncomendaError("MOTIVO", "Explique a divergência (valor, beneficiário, data…).");
    const state = p.decisao === "REJEITAR" ? "REJEITADO" : p.decisao;
    await tx.orderPayment.update({ where: { id: pay.id }, data: { state, analyzedById: p.userId, note: nota ?? pay.note, ...(p.decisao === "REJEITAR" ? { rejectedReason: nota } : {}) } });
    if (pay.orderId) await evento(tx, pay.orderId, `PAGAMENTO_${state}`, p.userId, { after: { pagamento: pay.id }, note: nota });
  }
  await logAudit(tx, { actorId: p.userId, action: `ENCOMENDA_PAGAMENTO_${p.decisao}`, targetType: "OrderPayment", targetId: pay.id });
  return { encomendaConfirmada, jaConfirmado: false };
}

/** Estorno: só a Administração, com comprovante anexado e motivo. Fica como lançamento separado (não apaga o pagamento original). */
export async function estornarPagamento(tx: Tx, p: { paymentId: string; adminId: string; amountCents: number; motivo: string; attachmentId: string }) {
  const pay = await tx.orderPayment.findUnique({ where: { id: p.paymentId } });
  if (!pay || !pay.orderId) throw new RegraEncomendaError("NAO_ENCONTRADO", "Pagamento não encontrado.");
  if (pay.state !== "CONFIRMADO" || pay.isRefund) throw new RegraEncomendaError("NAO_CONFIRMADO", "Só se estorna um pagamento confirmado.");
  if (p.motivo.trim().length < 3) throw new RegraEncomendaError("MOTIVO", "Informe o motivo do estorno.");
  if (!p.attachmentId) throw new RegraEncomendaError("COMPROVANTE", "Anexe o comprovante da devolução.");
  const valorOriginal = pay.confirmedCents ?? pay.amountCents;
  const jaEstornado = (await tx.orderPayment.findMany({ where: { orderId: pay.orderId, isRefund: true, state: "CONFIRMADO", note: { startsWith: `estorno de ${pay.id}` } } })).reduce((a, x) => a + x.amountCents, 0);
  if (!Number.isInteger(p.amountCents) || p.amountCents <= 0 || p.amountCents + jaEstornado > valorOriginal) throw new RegraEncomendaError("VALOR", "Valor de estorno inválido (maior que o pagamento).");
  await tx.orderPayment.create({
    data: { orderId: pay.orderId, method: pay.method, isRefund: true, state: "CONFIRMADO", amountCents: p.amountCents, confirmedCents: p.amountCents, attachmentId: p.attachmentId, receivedById: p.adminId, confirmedById: p.adminId, confirmedAt: new Date(), note: `estorno de ${pay.id}: ${p.motivo.trim()}` },
  });
  await evento(tx, pay.orderId, "ESTORNO", p.adminId, { after: { pagamento: pay.id, valor: p.amountCents }, note: p.motivo.trim() });
  await logAudit(tx, { actorId: p.adminId, action: "ENCOMENDA_ESTORNO", targetType: "OrderPayment", targetId: pay.id, metadata: { valor: p.amountCents } });
}

// ---------------------------------------------------------------- filas de conferência

export async function filaDeComprovantes(tx: Tx) {
  const pagamentos = await tx.orderPayment.findMany({
    where: { isRefund: false, OR: [{ orderId: null, state: { not: "REJEITADO" } }, { state: { in: ["RECEBIDO", "ANALISADO", "AGUARDANDO_BANCO", "DIVERGENTE"] } }] },
    include: { order: { select: { id: true, number: true, customerName: true, pickupDate: true } }, attachment: { select: { id: true, mimeType: true } } },
    orderBy: { createdAt: "asc" },
  });
  return pagamentos.map((x) => ({
    id: x.id, state: x.state, amountCents: x.amountCents, method: x.method, payerName: x.payerName, transactionId: x.transactionId, scheduled: x.scheduled, senderPhone: x.senderPhone, note: x.note,
    createdAt: x.createdAt.toISOString(), attachmentId: x.attachment?.id ?? null, attachmentMime: x.attachment?.mimeType ?? null,
    order: x.order ? { id: x.order.id, number: x.order.number, customerName: x.order.customerName, pickupDate: x.order.pickupDate ? isoDe(x.order.pickupDate) : null } : null,
  }));
}
