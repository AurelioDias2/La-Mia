import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { formatBRL } from "@/lib/money";

type Tx = PrismaClient | Prisma.TransactionClient;

export type TipoPendencia = "DINHEIRO" | "MAQUININHA" | "COMANDA" | "PRESTAR_CONTA";

export const ROTULO_PENDENCIA: Record<TipoPendencia, string> = {
  DINHEIRO: "Dinheiro que ficou com o motoboy",
  MAQUININHA: "Maquininha / extrato (prestar conta)",
  COMANDA: "Comanda que falta entregar",
  PRESTAR_CONTA: "Não prestou conta (fechamento)",
};

const dinheiro = (c: number) => formatBRL(c).replace(/ /g, " ");
const br = (d: Date) => d.toISOString().slice(0, 10).split("-").reverse().join("/");
const nomeMoto = (m: { fullName: string; nickname: string | null }) => m.nickname || m.fullName;
const hojeISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

/**
 * Deixa em aberto o que o motoboy ficou devendo (ele saiu na última rota e não voltou, ou voltou sem prestar conta):
 * dinheiro, maquininha, comanda ou fechamento. Fica na lista de cobrança até ser resolvido ou receber baixa da Administração.
 */
export async function criarPendencia(
  tx: Tx,
  p: { userId: string; shiftId: string; motoboyId: string; kind: TipoPendencia; amountCents?: number | null; orderRef?: string | null; note?: string | null; assignmentId?: string | null; auto?: boolean }
) {
  const [shift, motoboy] = await Promise.all([
    tx.deliveryShift.findUnique({ where: { id: p.shiftId } }),
    tx.motoboy.findUnique({ where: { id: p.motoboyId } }),
  ]);
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  if (!motoboy) throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Motoboy inexistente.");
  const nota = p.note?.trim() || "";
  const ref = p.orderRef?.trim() || null;

  let amount: number | null = null;
  let texto: string;
  if (p.kind === "DINHEIRO") {
    if (!Number.isInteger(p.amountCents) || (p.amountCents ?? 0) <= 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Informe quanto dinheiro ficou com o motoboy.");
    amount = p.amountCents!;
    texto = `Saiu com ${dinheiro(amount)} em dinheiro e não entregou`;
  } else if (p.kind === "COMANDA") {
    if (!ref && !nota) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Informe o número do pedido (ou escreva qual comanda está faltando).");
    texto = `Falta entregar a comanda${ref ? ` do pedido ${ref}` : ""}`;
  } else if (p.kind === "MAQUININHA") {
    texto = "Saiu com a maquininha e não prestou conta (devolver a maquininha e mostrar o extrato)";
  } else if (p.kind === "PRESTAR_CONTA") {
    texto = "Trabalhou no dia e ainda não prestou conta (fechamento do motoboy)";
  } else throw new RegraDeliveryError("TIPO_INVALIDO", "Tipo de pendência inválido.");

  const row = await tx.motoboyPendency.create({
    data: {
      shiftId: p.shiftId, motoboyId: p.motoboyId, kind: p.kind, amountCents: amount, orderRef: ref, assignmentId: p.assignmentId ?? null,
      description: nota ? `${texto} — ${nota}` : texto, auto: !!p.auto, createdById: p.userId,
    },
  });
  await logAudit(tx, { actorId: p.userId, action: "MOTOBOY_PENDENCY_CREATED", targetType: "MotoboyPendency", targetId: row.id, metadata: { kind: p.kind, motoboyId: p.motoboyId, amountCents: amount, orderRef: ref, auto: !!p.auto, dia: br(shift.businessDate) } });
  return row;
}

async function receivedCents(tx: Tx, pendencyId: string) {
  const movs = await tx.cashMovement.findMany({ where: { pendencyId, status: "ATIVO" }, select: { amountCents: true } });
  return movs.reduce((a, m) => a + m.amountCents, 0);
}

/** Confere o dinheiro devolvido: quando completa, quita; se um recebimento foi estornado, volta a ficar em aberto. */
export async function recalcularPendencia(tx: Tx, pendencyId: string, userId?: string) {
  const p = await tx.motoboyPendency.findUnique({ where: { id: pendencyId } });
  if (!p || p.kind !== "DINHEIRO" || p.status === "BAIXADA") return p;
  const recebido = await receivedCents(tx, p.id);
  const quitada = recebido >= (p.amountCents ?? 0);
  if (quitada && p.status === "ABERTA") return tx.motoboyPendency.update({ where: { id: p.id }, data: { status: "RESOLVIDA", resolvedAt: new Date(), resolvedById: userId ?? null, resolutionNote: "Dinheiro recebido" } });
  if (!quitada && p.status === "RESOLVIDA") return tx.motoboyPendency.update({ where: { id: p.id }, data: { status: "ABERTA", resolvedAt: null, resolvedById: null, resolutionNote: null } });
  return p;
}

/** O motoboy devolveu o dinheiro no caixa de hoje (pode ser em partes): entra como ENTRADA "Dinheiro entregue por motoboy", com foto. */
export async function receberDinheiroPendencia(tx: Tx, p: { userId: string; pendencyId: string; shiftId: string; amountCents: number; evidenceId: string | null }) {
  const pend = await tx.motoboyPendency.findUnique({ where: { id: p.pendencyId }, include: { motoboy: true, shift: { select: { businessDate: true } } } });
  if (!pend) throw new RegraDeliveryError("NAO_ENCONTRADO", "Pendência não encontrada.");
  if (pend.kind !== "DINHEIRO") throw new RegraDeliveryError("TIPO_INVALIDO", "Só pendência de dinheiro recebe valor no caixa.");
  if (pend.status !== "ABERTA") throw new RegraDeliveryError("PENDENCIA_FECHADA", "Essa pendência já foi resolvida.");
  const falta = (pend.amountCents ?? 0) - (await receivedCents(tx, pend.id));
  if (!Number.isInteger(p.amountCents) || p.amountCents <= 0) throw new RegraDeliveryError("VALOR_INVALIDO", "Informe quanto o motoboy entregou.");
  if (p.amountCents > falta) throw new RegraDeliveryError("VALOR_ACIMA", `O motoboy só deve ${dinheiro(falta)} dessa pendência.`);
  // Import tardio: delivery-caixa importa este arquivo (estorno recalcula a pendência).
  const { registrarMovimento } = await import("@/lib/delivery-caixa");
  const mov = await registrarMovimento(tx, {
    userId: p.userId, shiftId: p.shiftId, kind: "ENTRADA", category: "DINHEIRO_MOTOBOY", amountCents: p.amountCents, party: nomeMoto(pend.motoboy),
    reason: `Dinheiro que ficou em aberto do dia ${br(pend.shift.businessDate)}`, motoboyId: pend.motoboyId, evidenceId: p.evidenceId, pendencyId: pend.id, automatico: true,
  });
  const up = await recalcularPendencia(tx, pend.id, p.userId);
  await logAudit(tx, { actorId: p.userId, action: "MOTOBOY_PENDENCY_CASH_RECEIVED", targetType: "MotoboyPendency", targetId: pend.id, metadata: { amountCents: p.amountCents, movementId: mov.id, faltavaCents: falta } });
  return { movimento: mov, pendencia: up };
}

/** Maquininha devolvida / comanda entregue / contas prestadas. */
export async function resolverPendencia(tx: Tx, p: { userId: string; pendencyId: string; note?: string | null }) {
  const pend = await tx.motoboyPendency.findUnique({ where: { id: p.pendencyId } });
  if (!pend) throw new RegraDeliveryError("NAO_ENCONTRADO", "Pendência não encontrada.");
  if (pend.kind === "DINHEIRO") throw new RegraDeliveryError("USE_RECEBER", "Dinheiro se resolve recebendo o valor no caixa (ou a Administração dá baixa explicando o motivo).");
  if (pend.status !== "ABERTA") throw new RegraDeliveryError("PENDENCIA_FECHADA", "Essa pendência já foi resolvida.");
  const up = await tx.motoboyPendency.update({ where: { id: pend.id }, data: { status: "RESOLVIDA", resolvedAt: new Date(), resolvedById: p.userId, resolutionNote: p.note?.trim() || null } });
  await logAudit(tx, { actorId: p.userId, action: "MOTOBOY_PENDENCY_RESOLVED", targetType: "MotoboyPendency", targetId: pend.id, metadata: { kind: pend.kind, note: p.note?.trim() || null } });
  return up;
}

/** Só a Administração: dá baixa por outro caminho (descontar do pagamento, perdoar…). O motivo fica guardado. */
export async function baixarPendencia(tx: Tx, p: { userId: string; pendencyId: string; reason: string }) {
  const pend = await tx.motoboyPendency.findUnique({ where: { id: p.pendencyId } });
  if (!pend) throw new RegraDeliveryError("NAO_ENCONTRADO", "Pendência não encontrada.");
  if (pend.status !== "ABERTA") throw new RegraDeliveryError("PENDENCIA_FECHADA", "Essa pendência já foi resolvida.");
  if (p.reason.trim().length < 5) throw new RegraDeliveryError("DADOS_INCOMPLETOS", "Explique o motivo da baixa (ex.: descontado do pagamento).");
  const recebido = await receivedCents(tx, pend.id);
  const up = await tx.motoboyPendency.update({ where: { id: pend.id }, data: { status: "BAIXADA", resolvedAt: new Date(), resolvedById: p.userId, resolutionNote: p.reason.trim() } });
  await logAudit(tx, { actorId: p.userId, action: "MOTOBOY_PENDENCY_WRITTEN_OFF", targetType: "MotoboyPendency", targetId: pend.id, metadata: { kind: pend.kind, reason: p.reason.trim(), amountCents: pend.amountCents, recebidoCents: recebido } });
  return up;
}

/** A maquininha voltou pra loja: a pendência dela (se houver) está resolvida. */
export async function resolverMaquininhaDevolvida(tx: Tx, p: { userId: string; assignmentId: string }) {
  await tx.motoboyPendency.updateMany({
    where: { assignmentId: p.assignmentId, status: "ABERTA" },
    data: { status: "RESOLVIDA", resolvedAt: new Date(), resolvedById: p.userId, resolutionNote: "Maquininha devolvida" },
  });
}

/** O motoboy foi fechado: some a pendência de "não prestou conta" daquele dia. */
export async function resolverPrestarConta(tx: Tx, p: { userId: string; shiftId: string; motoboyId: string }) {
  await tx.motoboyPendency.updateMany({
    where: { shiftId: p.shiftId, motoboyId: p.motoboyId, kind: "PRESTAR_CONTA", status: "ABERTA" },
    data: { status: "RESOLVIDA", resolvedAt: new Date(), resolvedById: p.userId, resolutionNote: "Fechamento do motoboy feito" },
  });
}

/**
 * Ao encerrar o dia, o que ficou na rua vira pendência sozinho: maquininha que não voltou e motoboy que trabalhou
 * e não foi fechado. Rodar de novo não duplica.
 */
export async function registrarPendenciasDoEncerramento(
  tx: Tx,
  p: { userId: string; shiftId: string; naoFechados: { motoboyId: string }[]; maquininhas: { assignmentId: string; motoboyId: string; label: string }[] }
) {
  for (const m of p.maquininhas) {
    const ja = await tx.motoboyPendency.findFirst({ where: { assignmentId: m.assignmentId, status: "ABERTA" } });
    if (!ja) await criarPendencia(tx, { userId: p.userId, shiftId: p.shiftId, motoboyId: m.motoboyId, kind: "MAQUININHA", assignmentId: m.assignmentId, note: `maquininha ${m.label}`, auto: true });
  }
  for (const n of p.naoFechados) {
    const ja = await tx.motoboyPendency.findFirst({ where: { shiftId: p.shiftId, motoboyId: n.motoboyId, kind: "PRESTAR_CONTA", status: "ABERTA" } });
    if (!ja) await criarPendencia(tx, { userId: p.userId, shiftId: p.shiftId, motoboyId: n.motoboyId, kind: "PRESTAR_CONTA", auto: true });
  }
}

/** Reabrir o dia: as pendências que o sistema criou sozinho ao encerrar saem da lista (voltam se encerrar de novo). */
export async function removerPendenciasAutomaticasDoDia(tx: Tx, shiftId: string) {
  await tx.motoboyPendency.deleteMany({ where: { shiftId, auto: true, status: "ABERTA" } });
}

/**
 * Lista pra cobrança: o que está em aberto agrupado por motoboy (com a idade em dias e o que já foi devolvido),
 * a mensagem de cobrança pronta e os últimos resolvidos.
 */
export async function listarPendencias(tx: Tx) {
  const hoje = hojeISO();
  const [abertas, historico] = await Promise.all([
    tx.motoboyPendency.findMany({ where: { status: "ABERTA" }, include: { motoboy: { select: { id: true, fullName: true, nickname: true } }, shift: { select: { businessDate: true } }, receipts: { where: { status: "ATIVO" }, select: { amountCents: true } } }, orderBy: { createdAt: "asc" } }),
    tx.motoboyPendency.findMany({ where: { status: { not: "ABERTA" } }, include: { motoboy: { select: { fullName: true, nickname: true } }, shift: { select: { businessDate: true } } }, orderBy: { resolvedAt: "desc" }, take: 15 }),
  ]);

  const grupos = new Map<string, { motoboyId: string; nome: string; devidoCents: number; itens: ReturnType<typeof linha>[] }>();
  function linha(x: (typeof abertas)[number]) {
    const dia = x.shift.businessDate.toISOString().slice(0, 10);
    const recebido = x.receipts.reduce((a, r) => a + r.amountCents, 0);
    const dias = Math.max(0, Math.round((new Date(`${hoje}T00:00:00Z`).getTime() - new Date(`${dia}T00:00:00Z`).getTime()) / 86400000));
    return { id: x.id, tipo: x.kind as TipoPendencia, dia, diasEmAberto: dias, descricao: x.description, valorCents: x.amountCents, recebidoCents: recebido, faltaCents: x.amountCents != null ? x.amountCents - recebido : null, pedido: x.orderRef, automatica: x.auto };
  }
  for (const x of abertas) {
    const g = grupos.get(x.motoboyId) ?? { motoboyId: x.motoboyId, nome: nomeMoto(x.motoboy), devidoCents: 0, itens: [] };
    const l = linha(x);
    g.itens.push(l);
    g.devidoCents += l.faltaCents ?? 0;
    grupos.set(x.motoboyId, g);
  }
  const porMotoboy = Array.from(grupos.values()).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map((g) => ({
    ...g,
    mensagem: [
      `Oi ${g.nome}! Ficou em aberto com você:`,
      ...g.itens.map((i) => `• ${i.dia.split("-").reverse().join("/")} — ${i.descricao}${i.faltaCents != null && i.recebidoCents > 0 ? ` (já devolveu ${dinheiro(i.recebidoCents)}, falta ${dinheiro(i.faltaCents)})` : ""}`),
      g.devidoCents > 0 ? `Total em dinheiro: ${dinheiro(g.devidoCents)}.` : "",
      "Pode passar na loja hoje pra resolver? Obrigada!",
    ].filter(Boolean).join("\n"),
  }));

  return {
    total: abertas.length,
    devidoCents: porMotoboy.reduce((a, g) => a + g.devidoCents, 0),
    porMotoboy,
    historico: historico.map((x) => ({ id: x.id, motoboy: nomeMoto(x.motoboy), tipo: x.kind as TipoPendencia, dia: x.shift.businessDate.toISOString().slice(0, 10), descricao: x.description, situacao: x.status, nota: x.resolutionNote, quando: x.resolvedAt })),
  };
}

export async function contarPendenciasAbertas(tx: Tx) {
  return tx.motoboyPendency.count({ where: { status: "ABERTA" } });
}
