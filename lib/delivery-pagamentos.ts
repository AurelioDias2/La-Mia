import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { analisarPeriodo } from "@/lib/delivery-analises";
import { registrarMovimento, estornarMovimento } from "@/lib/delivery-caixa";
import { dataDoExpediente } from "@/lib/delivery-date";

type Tx = PrismaClient | Prisma.TransactionClient;

export const CICLOS = {
  SEG_QUI: "Segunda a quinta",
  SEX_DOM: "Sexta a domingo",
  SEMANA: "Semana inteira (segunda a domingo)",
  PERSONALIZADO: "Período personalizado",
} as const;
export type Ciclo = keyof typeof CICLOS;

const DIA = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Período (datas inclusivas, meia-noite UTC) de um ciclo da semana que contém `ref`. Personalizado usa as datas informadas. */
export function periodoDoCiclo(ciclo: Ciclo, ref: Date, personalizado?: { de: Date; ate: Date }): { de: Date; ate: Date } {
  if (ciclo === "PERSONALIZADO") {
    if (!personalizado) throw new RegraDeliveryError("PERIODO_INVALIDO", "Informe a data inicial e a final.");
    if (personalizado.ate < personalizado.de) throw new RegraDeliveryError("PERIODO_INVALIDO", "A data final é antes da inicial.");
    if ((personalizado.ate.getTime() - personalizado.de.getTime()) / DIA > 62) throw new RegraDeliveryError("PERIODO_INVALIDO", "Escolha no máximo 62 dias.");
    return personalizado;
  }
  const segunda = new Date(ref.getTime() - ((ref.getUTCDay() + 6) % 7) * DIA);
  const dia = (n: number) => new Date(segunda.getTime() + n * DIA);
  if (ciclo === "SEG_QUI") return { de: segunda, ate: dia(3) };
  if (ciclo === "SEX_DOM") return { de: dia(4), ate: dia(6) };
  return { de: segunda, ate: dia(6) };
}

/** Quanto o motoboy ganhou no período e quanto já foi pago/adiantado NESSE período (só registros ativos). */
export async function saldoDoPeriodo(tx: Tx, motoboyId: string, de: Date, ate: Date) {
  const [analise, pagos] = await Promise.all([
    analisarPeriodo(tx, de, ate),
    tx.motoboyPayment.findMany({ where: { motoboyId, status: "ATIVO", periodStart: de, periodEnd: ate } }),
  ]);
  const ganhoCents = analise.motoboys.find((m) => m.motoboyId === motoboyId)?.totalCents ?? 0;
  const pagoCents = pagos.filter((p) => p.kind === "PAGAMENTO").reduce((a, p) => a + p.amountCents, 0);
  const adiantadoCents = pagos.filter((p) => p.kind === "ADIANTAMENTO").reduce((a, p) => a + p.amountCents, 0);
  return { ganhoCents, pagoCents, adiantadoCents, saldoCents: ganhoCents - pagoCents - adiantadoCents };
}

const textoPeriodo = (de: Date, ate: Date) => `${iso(de).split("-").reverse().join("/")} a ${iso(ate).split("-").reverse().join("/")}`;

async function conferirComprovante(tx: Tx, evidenceId: string | null | undefined, userId: string) {
  if (!evidenceId) throw new RegraDeliveryError("FOTO_OBRIGATORIA", "O comprovante do pagamento é obrigatório.");
  const f = await tx.evidence.findUnique({
    where: { id: evidenceId },
    select: { kind: true, uploadedById: true, closingSiteReport: { select: { id: true } }, closingCardReport: { select: { id: true } }, cashMovement: { select: { id: true } }, motoboyPayment: { select: { id: true } } },
  });
  if (!f || f.kind !== "PAGAMENTO_MOTOBOY" || f.uploadedById !== userId || f.closingSiteReport || f.closingCardReport || f.cashMovement || f.motoboyPayment) {
    throw new RegraDeliveryError("FOTO_INVALIDA", "Comprovante inválido. Envie de novo.");
  }
  return tx.evidence.findUniqueOrThrow({ where: { id: evidenceId } });
}

/**
 * Pagamento ou adiantamento a motoboy.
 *  - comprovante OBRIGATÓRIO (Pix ou foto do dinheiro/recibo);
 *  - pagamento nunca passa do saldo do período (ganho − já pago − adiantado): pagamento parcial é permitido;
 *  - períodos que se cruzam sem serem idênticos são recusados (evita pagar o mesmo dia duas vezes);
 *  - mesmo valor/período/motoboy em menos de 10 min é tratado como duplicidade, a menos que seja confirmado;
 *  - Pix só pra chave aprovada; em dinheiro, a SAÍDA do caixa é lançada sozinha (exige expediente aberto).
 */
export async function registrarPagamento(
  tx: Tx,
  p: {
    userId: string;
    motoboyId: string;
    kind: "PAGAMENTO" | "ADIANTAMENTO";
    cycle: Ciclo;
    refDate?: Date;
    custom?: { de: Date; ate: Date };
    amountCents: number;
    method: "PIX" | "DINHEIRO";
    evidenceId: string | null | undefined;
    note?: string | null;
    confirmarDuplicado?: boolean;
  }
) {
  if (!Number.isInteger(p.amountCents) || p.amountCents <= 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Informe um valor maior que zero.");
  const motoboy = await tx.motoboy.findUnique({ where: { id: p.motoboyId } });
  if (!motoboy) throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Motoboy inexistente.");
  const note = p.note?.trim() ?? "";
  if (p.kind === "ADIANTAMENTO" && note.length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Adiantamento precisa de uma justificativa por escrito.");

  if (p.method === "PIX") {
    if (!motoboy.pixKey) throw new RegraDeliveryError("PIX_NAO_CADASTRADO", "Esse motoboy não tem chave Pix cadastrada.");
    if (motoboy.pixPendingReview) throw new RegraDeliveryError("PIX_EM_CONFERENCIA", "A chave Pix mudou e ainda não foi aprovada pela Administração.");
  }

  const { de, ate } = periodoDoCiclo(p.cycle, p.refDate ?? dataDoExpediente(), p.custom);

  // Período que cruza outro já pago (e não é o mesmo) → risco de pagar o mesmo dia duas vezes.
  const cruzando = await tx.motoboyPayment.findFirst({
    where: { motoboyId: p.motoboyId, status: "ATIVO", periodStart: { lte: ate }, periodEnd: { gte: de }, NOT: { periodStart: de, periodEnd: ate } },
  });
  if (cruzando) {
    throw new RegraDeliveryError("PERIODO_SOBREPOSTO", `Esse período cruza com um já pago (${textoPeriodo(cruzando.periodStart, cruzando.periodEnd)}). Use o mesmo período ou um que não se cruze.`);
  }

  const s = await saldoDoPeriodo(tx, p.motoboyId, de, ate);
  if (p.kind === "PAGAMENTO") {
    if (s.saldoCents <= 0) throw new RegraDeliveryError("SEM_SALDO", "Não há saldo a pagar nesse período (já foi pago ou adiantado).");
    if (p.amountCents > s.saldoCents) {
      throw new RegraDeliveryError("PAGAMENTO_MAIOR_QUE_SALDO", `O valor passa do saldo do período (${(s.saldoCents / 100).toFixed(2).replace(".", ",")}). Pague até o saldo, ou use Adiantamento com justificativa.`);
    }
  }

  const recente = new Date(Date.now() - 10 * 60000);
  const dup = await tx.motoboyPayment.findFirst({
    where: { motoboyId: p.motoboyId, kind: p.kind, status: "ATIVO", periodStart: de, periodEnd: ate, amountCents: p.amountCents, createdAt: { gte: recente } },
  });
  if (dup && !p.confirmarDuplicado) {
    throw new RegraDeliveryError("POSSIVEL_DUPLICIDADE", "Já existe um lançamento igual (mesmo motoboy, período e valor) feito há poucos minutos. Confirme só se for outro pagamento de verdade.");
  }

  const ev = await conferirComprovante(tx, p.evidenceId, p.userId);

  let cashMovementId: string | null = null;
  if (p.method === "DINHEIRO") {
    const shift = await tx.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
    if (!shift) throw new RegraDeliveryError("SEM_EXPEDIENTE", "Pagamento em dinheiro sai do caixa: abra o expediente de hoje primeiro.");
    // O mesmo comprovante vale pro caixa: guardamos uma cópia ligada à saída (cada foto prova um lançamento só).
    const copia = await tx.evidence.create({
      data: { kind: "CAIXA_MOVIMENTO", mimeType: ev.mimeType, sizeBytes: ev.sizeBytes, sha256: ev.sha256, data: ev.data, uploadedById: p.userId },
      select: { id: true },
    });
    const nome = motoboy.nickname || motoboy.fullName;
    const mov = await registrarMovimento(tx, {
      userId: p.userId, shiftId: shift.id, kind: "SAIDA", category: p.kind === "PAGAMENTO" ? "PAGAMENTO_MOTOBOY" : "ADIANTAMENTO",
      amountCents: p.amountCents, party: nome,
      reason: `${p.kind === "PAGAMENTO" ? "Pagamento" : "Adiantamento"} em dinheiro a ${nome} (${textoPeriodo(de, ate)})${note ? ` — ${note}` : ""}`,
      motoboyId: p.motoboyId, evidenceId: copia.id, automatico: true,
    });
    cashMovementId = mov.id;
  }

  const pagamento = await tx.motoboyPayment.create({
    data: {
      motoboyId: p.motoboyId, kind: p.kind, cycle: p.cycle, periodStart: de, periodEnd: ate, amountCents: p.amountCents, method: p.method,
      earnedCents: s.ganhoCents, paidBeforeCents: s.pagoCents + s.adiantadoCents, note: note || null,
      evidenceId: p.evidenceId!, cashMovementId, createdById: p.userId,
    },
  });
  await logAudit(tx, {
    actorId: p.userId, action: "MOTOBOY_PAYMENT_CREATED", targetType: "MotoboyPayment", targetId: pagamento.id,
    metadata: { motoboyId: p.motoboyId, kind: p.kind, method: p.method, amountCents: p.amountCents, periodo: textoPeriodo(de, ate), earnedCents: s.ganhoCents },
  });
  return pagamento;
}

/** Só a Administração. O pagamento continua guardado; em dinheiro, a saída do caixa também é estornada. */
export async function estornarPagamento(tx: Tx, p: { userId: string; paymentId: string; reason: string }) {
  const pg = await tx.motoboyPayment.findUnique({ where: { id: p.paymentId } });
  if (!pg) throw new RegraDeliveryError("NAO_ENCONTRADO", "Pagamento não encontrado.");
  if (pg.status !== "ATIVO") throw new RegraDeliveryError("JA_ESTORNADO", "Esse pagamento já foi estornado.");
  if (p.reason.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique o motivo do estorno.");
  if (pg.cashMovementId) {
    await estornarMovimento(tx, { userId: p.userId, movementId: pg.cashMovementId, reason: `Pagamento estornado: ${p.reason.trim()}` });
  }
  const up = await tx.motoboyPayment.update({
    where: { id: pg.id },
    data: { status: "ESTORNADO", reversedAt: new Date(), reversedById: p.userId, reversalReason: p.reason.trim() },
  });
  await logAudit(tx, { actorId: p.userId, action: "MOTOBOY_PAYMENT_REVERSED", targetType: "MotoboyPayment", targetId: pg.id, metadata: { reason: p.reason.trim() } });
  return up;
}

/** Tela de pagamentos: por motoboy, quanto ganhou, quanto já saiu, saldo, e dias sem fechamento (risco de pagar a menos). */
export async function resumoPagamentos(tx: Tx, de: Date, ate: Date) {
  const [analise, pagamentos, turnos, cadastro] = await Promise.all([
    analisarPeriodo(tx, de, ate),
    tx.motoboyPayment.findMany({
      where: { periodStart: de, periodEnd: ate },
      orderBy: { createdAt: "desc" },
      include: { motoboy: { select: { fullName: true, nickname: true } } },
    }),
    tx.deliveryShift.findMany({
      where: { businessDate: { gte: de, lte: ate } },
      select: { id: true, businessDate: true, motoboys: { select: { motoboyId: true } }, motoboyClosings: { where: { status: "ATIVO" }, select: { motoboyId: true } } },
    }),
    tx.motoboy.findMany({ where: { active: true }, select: { id: true, fullName: true, nickname: true, pixKeyType: true, pixKey: true, pixHolderName: true, pixPendingReview: true } }),
  ]);
  const semFechamento = new Map<string, string[]>();
  for (const t of turnos) {
    const fechados = new Set(t.motoboyClosings.map((c) => c.motoboyId));
    for (const m of t.motoboys) if (!fechados.has(m.motoboyId)) semFechamento.set(m.motoboyId, [...(semFechamento.get(m.motoboyId) ?? []), iso(t.businessDate)]);
  }
  // Quem não ganhou nada mas tem pagamento/adiantamento no período também aparece.
  // Motoboys ativos sem movimento também entram (dá pra adiantar pra quem ainda não fez entrega no período).
  const ids = new Set([...cadastro.map((m) => m.id), ...analise.motoboys.map((m) => m.motoboyId), ...pagamentos.map((p) => p.motoboyId)]);
  const linhas = Array.from(ids).map((id) => {
    const a = analise.motoboys.find((m) => m.motoboyId === id);
    const meus = pagamentos.filter((p) => p.motoboyId === id && p.status === "ATIVO");
    const pago = meus.filter((p) => p.kind === "PAGAMENTO").reduce((s, p) => s + p.amountCents, 0);
    const adiantado = meus.filter((p) => p.kind === "ADIANTAMENTO").reduce((s, p) => s + p.amountCents, 0);
    const ganho = a?.totalCents ?? 0;
    const pg = pagamentos.find((p) => p.motoboyId === id);
    const cad = cadastro.find((m) => m.id === id);
    return {
      motoboyId: id, nome: a?.nome ?? (cad ? cad.nickname || cad.fullName : undefined) ?? (pg?.motoboy.nickname || pg?.motoboy.fullName) ?? "—",
      pix: cad?.pixKey ? { tipo: cad.pixKeyType, chave: cad.pixKey, titular: cad.pixHolderName, emConferencia: cad.pixPendingReview } : null,
      ganhoCents: ganho, pagoCents: pago, adiantadoCents: adiantado, saldoCents: ganho - pago - adiantado,
      situacao: ganho - pago - adiantado <= 0 && ganho > 0 ? "PAGO" : pago + adiantado > 0 ? "PARCIAL" : "PENDENTE",
      diasSemFechamento: semFechamento.get(id) ?? [],
    };
  });
  linhas.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  return {
    de: iso(de), ate: iso(ate), motoboys: linhas,
    pagamentos: pagamentos.map((p) => ({
      id: p.id, motoboyId: p.motoboyId, nome: p.motoboy.nickname || p.motoboy.fullName, kind: p.kind, method: p.method, amountCents: p.amountCents,
      note: p.note, evidenceId: p.evidenceId, status: p.status, reversalReason: p.reversalReason, createdAt: p.createdAt,
    })),
  };
}
