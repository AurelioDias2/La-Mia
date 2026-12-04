import { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { alocarSaida, aplicarMovimentos, dataOperacional, erro, isoDia, quantidadeNaUnidadeDoItem, travarItens, type LinhaMovimento, type Tx } from "@/lib/estoque-core";
import { D, ZERO, type Unidade } from "@/lib/estoque-unidades";

// Transferência entre locais com aprovação:
//   SOLICITADA  → o operador pede (nada se move).
//   EM_TRANSITO → o Gestor aprova e envia: a quantidade SAI da origem (FEFO). Até chegar, não está em nenhum local.
//   RECEBIDA    → quem recebe confere: o que chegou ENTRA no destino, nos mesmos lotes; o que não chegou VOLTA para a origem e fica marcado como divergência.
// Recusada ou cancelada (só antes do envio) não mexe no saldo.

export const ROTULO_STATUS_TRANSFERENCIA: Record<string, string> = { SOLICITADA: "Aguardando aprovação", EM_TRANSITO: "A caminho", RECEBIDA: "Recebida", RECUSADA: "Recusada", CANCELADA: "Cancelada" };
type Parte = { lotId: string | null; quantity: string };

async function localAtivo(tx: Tx, id: string, rotulo: string) {
  const l = await tx.stockLocation.findUnique({ where: { id } });
  if (!l || !l.active) throw erro("LOCAL_INVALIDO", `${rotulo}: local não encontrado ou desativado.`);
  return l;
}

export async function pedirTransferencia(tx: Tx, p: { userId: string; fromLocationId: string; toLocationId: string; note?: string | null; linhas: { itemId: string; quantity: Prisma.Decimal; unit?: Unidade | null }[] }) {
  if (p.fromLocationId === p.toLocationId) throw erro("LOCAIS_IGUAIS", "Origem e destino precisam ser diferentes.");
  await localAtivo(tx, p.fromLocationId, "Origem");
  await localAtivo(tx, p.toLocationId, "Destino");
  if (!p.linhas.length) throw erro("SEM_LINHAS", "Escolha pelo menos um item.");
  const soma = new Map<string, Prisma.Decimal>();
  for (const l of p.linhas) {
    const q = await quantidadeNaUnidadeDoItem(tx, l.itemId, l.quantity, l.unit);
    if (q.lte(0)) throw erro("QUANTIDADE_INVALIDA", "A quantidade precisa ser maior que zero.");
    soma.set(l.itemId, (soma.get(l.itemId) ?? ZERO).add(q));
  }
  const itens = await tx.stockItem.findMany({ where: { id: { in: [...soma.keys()] } }, select: { id: true, name: true, active: true, controlled: true } });
  if (itens.length !== soma.size) throw erro("ITEM_INVALIDO", "Algum item não foi encontrado.");
  for (const i of itens) if (!i.active || !i.controlled) throw erro("ITEM_INVALIDO", `${i.name}: item inativo ou sem controle de estoque.`);
  const t = await tx.stockTransfer.create({
    data: { fromLocationId: p.fromLocationId, toLocationId: p.toLocationId, note: p.note?.trim() || null, requestedById: p.userId, lines: { create: [...soma.entries()].map(([itemId, requestedQty]) => ({ itemId, requestedQty })) } },
  });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_TRANSFERENCIA_PEDIDA", targetType: "StockTransfer", targetId: t.id, metadata: { numero: t.number, itens: soma.size } });
  return t;
}

async function carregar(tx: Tx, id: string) {
  const t = await tx.stockTransfer.findUnique({ where: { id }, include: { lines: true } });
  if (!t) throw erro("NAO_ENCONTRADA", "Transferência não encontrada.");
  return t;
}

/** Gestor aprova e envia. Pode reduzir a quantidade de uma linha (0 tira o item); nunca aumentar o que foi pedido. */
export async function enviarTransferencia(tx: Tx, p: { id: string; userId: string; ajustes?: { lineId: string; quantity: Prisma.Decimal }[] }) {
  const t = await carregar(tx, p.id);
  if (t.status !== "SOLICITADA") throw erro("STATUS_INVALIDO", "Só dá pra enviar uma transferência que está aguardando aprovação.");
  const ajuste = new Map((p.ajustes ?? []).map((a) => [a.lineId, a.quantity]));
  for (const a of ajuste.keys()) if (!t.lines.some((l) => l.id === a)) throw erro("LINHA_INVALIDA", "Linha que não é dessa transferência.");
  await travarItens(tx, t.lines.map((l) => l.itemId));
  const hoje = dataOperacional();
  const movs: LinhaMovimento[] = [];
  const partesPorLinha = new Map<string, Parte[]>();
  const enviado = new Map<string, Prisma.Decimal>();
  for (const l of t.lines) {
    const q = ajuste.get(l.id) ?? l.requestedQty;
    if (q.lt(0)) throw erro("QUANTIDADE_INVALIDA", "A quantidade não pode ser negativa.");
    if (q.gt(l.requestedQty)) throw erro("QUANTIDADE_INVALIDA", "Não dá pra enviar mais do que foi pedido. Peça uma nova transferência.");
    enviado.set(l.id, q);
    if (q.isZero()) continue;
    const partes = await alocarSaida(tx, l.itemId, t.fromLocationId, q);
    partesPorLinha.set(l.id, partes.map((x) => ({ lotId: x.lotId, quantity: x.quantity.toString() })));
    partes.forEach((pt, i) => movs.push({
      itemId: l.itemId, locationId: t.fromLocationId, quantity: pt.quantity.neg(), kind: "TRANSFERENCIA", reason: "TRANSFERENCIA_ENVIO", note: `Transferência #${t.number}`,
      operationalDate: hoje, userId: p.userId, lotId: pt.lotId, refType: "TRANSFERENCIA", refId: t.id, groupId: `trf-${t.id}`, idempotencyKey: `trf:${t.id}:${l.id}:o${i}`,
    }));
  }
  if (!movs.length) throw erro("NADA_A_ENVIAR", "Todas as quantidades ficaram zeradas. Se não vai enviar nada, recuse a transferência.");
  await aplicarMovimentos(tx, movs);
  for (const l of t.lines) await tx.stockTransferLine.update({ where: { id: l.id }, data: { sentQty: enviado.get(l.id)!, parts: (partesPorLinha.get(l.id) ?? []) as Prisma.InputJsonValue } });
  await tx.stockTransfer.update({ where: { id: t.id }, data: { status: "EM_TRANSITO", sentById: p.userId, sentAt: new Date() } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_TRANSFERENCIA_ENVIADA", targetType: "StockTransfer", targetId: t.id, metadata: { numero: t.number } });
}

/** Quem recebe confere: o que chegou entra no destino (mesmos lotes); o que faltou volta para a origem e a transferência fica marcada com divergência. */
export async function receberTransferencia(tx: Tx, p: { id: string; userId: string; recebidos: { lineId: string; quantity: Prisma.Decimal }[]; note?: string | null }) {
  const t = await carregar(tx, p.id);
  if (t.status !== "EM_TRANSITO") throw erro("STATUS_INVALIDO", "Só dá pra receber uma transferência que está a caminho.");
  const rec = new Map(p.recebidos.map((r) => [r.lineId, r.quantity]));
  await travarItens(tx, t.lines.map((l) => l.itemId));
  const hoje = dataOperacional();
  const movs: LinhaMovimento[] = [];
  let divergencia = false;
  const finais = new Map<string, Prisma.Decimal>();
  for (const l of t.lines) {
    const enviado = l.sentQty ?? ZERO;
    if (enviado.isZero()) { finais.set(l.id, ZERO); continue; }
    const q = rec.get(l.id);
    if (!q) throw erro("SEM_QUANTIDADE", "Informe quanto chegou de cada item (0 se não chegou).");
    if (q.lt(0)) throw erro("QUANTIDADE_INVALIDA", "A quantidade não pode ser negativa.");
    if (q.gt(enviado)) throw erro("CHEGOU_A_MAIS", "Chegou mais do que foi enviado? Não dá pra receber além do enviado: avise o Gestor para conferir o envio.");
    finais.set(l.id, q);
    if (q.lt(enviado)) divergencia = true;
    let resta = q;
    ((l.parts as Parte[] | null) ?? []).forEach((pt, i) => {
      const parte = D(pt.quantity);
      const chegou = resta.lt(parte) ? resta : parte;
      resta = resta.sub(chegou);
      const faltou = parte.sub(chegou);
      const base = { itemId: l.itemId, kind: "TRANSFERENCIA" as const, operationalDate: hoje, userId: p.userId, lotId: pt.lotId, refType: "TRANSFERENCIA", refId: t.id, groupId: `trf-${t.id}` };
      if (chegou.gt(0)) movs.push({ ...base, locationId: t.toLocationId, quantity: chegou, reason: "TRANSFERENCIA", note: `Transferência #${t.number}`, idempotencyKey: `trf:${t.id}:${l.id}:d${i}` });
      if (faltou.gt(0)) movs.push({ ...base, locationId: t.fromLocationId, quantity: faltou, reason: "TRANSFERENCIA_DIVERGENCIA", note: `Transferência #${t.number}: não chegou, voltou à origem`, idempotencyKey: `trf:${t.id}:${l.id}:r${i}` });
    });
  }
  const nota = p.note?.trim() || null;
  if (divergencia && !nota) throw erro("EXPLIQUE_DIFERENCA", "Chegou menos do que foi enviado. Explique o que aconteceu (ex.: caixa quebrada, faltou na entrega).");
  if (movs.length) await aplicarMovimentos(tx, movs);
  for (const l of t.lines) await tx.stockTransferLine.update({ where: { id: l.id }, data: { receivedQty: finais.get(l.id) ?? ZERO } });
  await tx.stockTransfer.update({ where: { id: t.id }, data: { status: "RECEBIDA", receivedById: p.userId, receivedAt: new Date(), hasDivergence: divergencia, resolutionNote: nota } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_TRANSFERENCIA_RECEBIDA", targetType: "StockTransfer", targetId: t.id, metadata: { numero: t.number, divergencia } });
  return { divergencia };
}

export async function recusarTransferencia(tx: Tx, p: { id: string; userId: string; motivo: string }) {
  const t = await carregar(tx, p.id);
  if (t.status !== "SOLICITADA") throw erro("STATUS_INVALIDO", "Só dá pra recusar uma transferência que está aguardando aprovação.");
  const motivo = p.motivo.trim();
  if (motivo.length < 3) throw erro("MOTIVO_OBRIGATORIO", "Diga o motivo da recusa.");
  await tx.stockTransfer.update({ where: { id: t.id }, data: { status: "RECUSADA", resolutionNote: motivo } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_TRANSFERENCIA_RECUSADA", targetType: "StockTransfer", targetId: t.id, metadata: { numero: t.number } });
}

/** Cancelar vale só antes do envio; quem pediu cancela a sua, o Gestor cancela qualquer uma. */
export async function cancelarTransferencia(tx: Tx, p: { id: string; userId: string; gestor: boolean }) {
  const t = await carregar(tx, p.id);
  if (t.status !== "SOLICITADA") throw erro("STATUS_INVALIDO", "Depois de enviada não dá pra cancelar: receba e informe o que chegou.");
  if (!p.gestor && t.requestedById !== p.userId) throw erro("SEM_PERMISSAO", "Só quem pediu ou o Gestor cancela.");
  await tx.stockTransfer.update({ where: { id: t.id }, data: { status: "CANCELADA" } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_TRANSFERENCIA_CANCELADA", targetType: "StockTransfer", targetId: t.id, metadata: { numero: t.number } });
}

export async function listarTransferencias(tx: Tx, p: { status?: string | null } = {}) {
  const ts = await tx.stockTransfer.findMany({ where: p.status ? { status: p.status } : {}, orderBy: { number: "desc" }, take: 100, include: { lines: true } });
  const itens = new Map((await tx.stockItem.findMany({ where: { id: { in: [...new Set(ts.flatMap((t) => t.lines.map((l) => l.itemId)))] } }, select: { id: true, name: true, unit: true } })).map((i) => [i.id, i]));
  const locais = new Map((await tx.stockLocation.findMany({ select: { id: true, name: true } })).map((l) => [l.id, l.name]));
  const users = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(ts.flatMap((t) => [t.requestedById, t.sentById, t.receivedById].filter((x): x is string => !!x)))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  return ts.map((t) => ({
    id: t.id, numero: t.number, status: t.status, statusRotulo: ROTULO_STATUS_TRANSFERENCIA[t.status] ?? t.status, origemId: t.fromLocationId, destinoId: t.toLocationId,
    origem: locais.get(t.fromLocationId) ?? "?", destino: locais.get(t.toLocationId) ?? "?", observacao: t.note, pediu: users.get(t.requestedById) ?? "?", pedidoEm: t.createdAt.toISOString(),
    enviouEm: t.sentAt?.toISOString() ?? null, enviadoPor: t.sentById ? users.get(t.sentById) ?? null : null, recebeuEm: t.receivedAt?.toISOString() ?? null, recebidoPor: t.receivedById ? users.get(t.receivedById) ?? null : null,
    divergencia: t.hasDivergence, nota: t.resolutionNote, dia: isoDia(t.createdAt),
    linhas: t.lines.map((l) => ({ id: l.id, itemId: l.itemId, nome: itens.get(l.itemId)?.name ?? "?", unidade: (itens.get(l.itemId)?.unit ?? "UN") as Unidade, pedido: l.requestedQty.toString(), enviado: l.sentQty?.toString() ?? null, recebido: l.receivedQty?.toString() ?? null })),
  }));
}
