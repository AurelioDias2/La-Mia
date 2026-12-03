import { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { aplicarMovimentos, dataOperacional, erro, escolherLocal, isoDia, saldosDosItens, saldoVazio, travarItens, type Tx } from "@/lib/estoque-core";
import { D, type Unidade } from "@/lib/estoque-unidades";

// Contagem física (inventário): conta → revisa as diferenças → o Gestor aprova → só o que foi aprovado vira ajuste.
// Se o saldo mudou DURANTE a contagem (alguém movimentou), a linha pede recontagem em vez de ajustar no escuro.

async function saldoNoLocal(tx: Tx, itemIds: string[], locationId: string) {
  const mapa = await saldosDosItens(tx, itemIds, locationId);
  return (id: string) => (mapa.get(id) ?? saldoVazio()).fisico;
}

export async function abrirContagem(tx: Tx, p: { userId: string; locationId?: string | null; category?: string | null }) {
  const loc = await escolherLocal(tx, p.locationId);
  const aberta = await tx.stockCount.findFirst({ where: { locationId: loc.id, status: { in: ["ABERTA", "EM_REVISAO"] }, category: p.category?.trim() || null } });
  if (aberta) throw erro("CONTAGEM_ABERTA", `Já existe a contagem #${aberta.number} aberta para esse local${p.category ? " e categoria" : ""}. Termine ou cancele antes de abrir outra.`);
  const itens = await tx.stockItem.findMany({ where: { active: true, controlled: true, ...(p.category?.trim() ? { category: p.category.trim() } : {}) }, select: { id: true } });
  if (!itens.length) throw erro("SEM_ITENS", "Não há itens para contar nessa seleção.");
  const saldo = await saldoNoLocal(tx, itens.map((i) => i.id), loc.id);
  const c = await tx.stockCount.create({
    data: { locationId: loc.id, category: p.category?.trim() || null, createdById: p.userId, lines: { create: itens.map((i) => ({ itemId: i.id, expectedQty: saldo(i.id) })) } },
  });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_CONTAGEM_ABERTA", targetType: "StockCount", targetId: c.id, metadata: { numero: c.number } });
  return c;
}

async function contagemAberta(tx: Tx, countId: string) {
  const c = await tx.stockCount.findUnique({ where: { id: countId } });
  if (!c) throw erro("NAO_ENCONTRADA", "Contagem não encontrada.");
  if (!["ABERTA", "EM_REVISAO"].includes(c.status)) throw erro("CONTAGEM_ENCERRADA", "Essa contagem já foi encerrada.");
  return c;
}

/** Anota o que foi contado de um item. Contar de novo substitui a contagem e atualiza a base (resolve o "saldo mudou"). */
export async function contarItem(tx: Tx, p: { countId: string; itemId: string; quantity: Prisma.Decimal }) {
  const c = await contagemAberta(tx, p.countId);
  if (p.quantity.lt(0)) throw erro("QUANTIDADE_INVALIDA", "A contagem não pode ser negativa.");
  const linha = await tx.stockCountLine.findUnique({ where: { countId_itemId: { countId: p.countId, itemId: p.itemId } } });
  if (!linha) throw erro("ITEM_FORA_DA_CONTAGEM", "Esse item não faz parte dessa contagem.");
  const atual = (await saldoNoLocal(tx, [p.itemId], c.locationId))(p.itemId);
  // A base é o saldo no MOMENTO da contagem: se mexerem no estoque depois disso, a revisão avisa e pede recontagem.
  await tx.stockCountLine.update({ where: { id: linha.id }, data: { countedQty: p.quantity, expectedQty: atual, needsRecount: false, approved: false } });
}

export type LinhaRevisao = { itemId: string; nome: string; unidade: Unidade; codigo: string; esperado: string; atual: string; contado: string | null; diferenca: string | null; mudouDuranteContagem: boolean; movimentosDesdeInicio: { quando: string; quantity: string; motivo: string | null }[]; aprovado: boolean };

/** Revisão: compara o contado com o saldo ATUAL. Se o saldo mudou desde o início da contagem, mostra os movimentos e pede recontagem. */
export async function revisarContagem(tx: Tx, countId: string) {
  const c = await tx.stockCount.findUnique({ where: { id: countId }, include: { lines: { include: { item: true } }, location: true } });
  if (!c) throw erro("NAO_ENCONTRADA", "Contagem não encontrada.");
  const saldo = await saldoNoLocal(tx, c.lines.map((l) => l.itemId), c.locationId);
  const linhas: LinhaRevisao[] = [];
  for (const l of c.lines) {
    const atual = saldo(l.itemId);
    const mudou = !atual.equals(l.expectedQty);
    if (mudou && l.countedQty !== null && !l.needsRecount && c.status !== "APLICADA") await tx.stockCountLine.update({ where: { id: l.id }, data: { needsRecount: true, approved: false } });
    const movs = mudou ? await tx.stockMovement.findMany({ where: { itemId: l.itemId, locationId: c.locationId, createdAt: { gt: c.createdAt } }, orderBy: { createdAt: "asc" } }) : [];
    linhas.push({
      itemId: l.itemId, nome: l.item.name, unidade: l.item.unit as Unidade, codigo: l.item.internalCode, esperado: l.expectedQty.toString(), atual: atual.toString(), contado: l.countedQty?.toString() ?? null,
      diferenca: l.countedQty !== null ? l.countedQty.sub(atual).toString() : null, mudouDuranteContagem: mudou && l.countedQty !== null,
      movimentosDesdeInicio: movs.map((m) => ({ quando: m.createdAt.toISOString(), quantity: m.quantity.toString(), motivo: m.reason })), aprovado: l.approved,
    });
  }
  return { id: c.id, numero: c.number, status: c.status, local: c.location.name, categoria: c.category, aberta: c.createdAt.toISOString(), linhas, contadas: linhas.filter((x) => x.contado !== null).length, comDiferenca: linhas.filter((x) => x.diferenca !== null && !D(x.diferenca).isZero()).length };
}

/**
 * Aplica SÓ o que o Gestor aprovou: cada diferença vira um movimento de ajuste (com motivo, hora e usuário).
 * Linha com recontagem pendente não pode ser aprovada. Itens não aprovados não mudam.
 */
export async function aplicarContagem(tx: Tx, p: { countId: string; userId: string; aprovar: string[]; encerrar?: boolean }) {
  const c = await contagemAberta(tx, p.countId);
  const rev = await revisarContagem(tx, p.countId);
  const escolhidas = rev.linhas.filter((l) => p.aprovar.includes(l.itemId));
  if (!escolhidas.length) throw erro("NADA_APROVADO", "Marque quais diferenças você aprova ajustar.");
  for (const l of escolhidas) {
    if (l.contado === null) throw erro("SEM_CONTAGEM", `${l.nome}: ainda não foi contado.`);
    if (l.mudouDuranteContagem) throw erro("RECONTAR", `${l.nome}: o saldo mudou durante a contagem. Conte de novo antes de aprovar.`);
  }
  await travarItens(tx, escolhidas.map((l) => l.itemId));
  const dia = dataOperacional();
  const ajustados: { itemId: string; nome: string; diferenca: string }[] = [];
  for (const l of escolhidas) {
    const dif = D(l.diferenca!);
    await tx.stockCountLine.update({ where: { countId_itemId: { countId: c.id, itemId: l.itemId } }, data: { approved: true } });
    if (dif.isZero()) continue;
    await aplicarMovimentos(tx, [{
      itemId: l.itemId, locationId: c.locationId, quantity: dif, kind: "AJUSTE_INVENTARIO", reason: "INVENTARIO", note: `Contagem #${c.number}: contado ${l.contado}, sistema ${l.atual}`,
      operationalDate: dia, userId: p.userId, refType: "INVENTARIO", refId: c.id, idempotencyKey: `inventario:${c.id}:${l.itemId}`,
    }]);
    ajustados.push({ itemId: l.itemId, nome: l.nome, diferenca: l.diferenca! });
  }
  const restantes = await tx.stockCountLine.count({ where: { countId: c.id, approved: false, countedQty: { not: null } } });
  const fechar = p.encerrar ?? restantes === 0;
  await tx.stockCount.update({ where: { id: c.id }, data: fechar ? { status: "APLICADA", appliedAt: new Date(), appliedById: p.userId } : { status: "EM_REVISAO" } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_CONTAGEM_APLICADA", targetType: "StockCount", targetId: c.id, metadata: { ajustes: ajustados.length } });
  return { ajustados, encerrada: fechar };
}

/** Encerra sem ajustar mais nada: o que não foi aprovado não muda o saldo. */
export async function encerrarContagem(tx: Tx, p: { countId: string; userId: string }) {
  await contagemAberta(tx, p.countId);
  await tx.stockCount.update({ where: { id: p.countId }, data: { status: "APLICADA", appliedAt: new Date(), appliedById: p.userId } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_CONTAGEM_ENCERRADA", targetType: "StockCount", targetId: p.countId });
}

export async function cancelarContagem(tx: Tx, p: { countId: string; userId: string }) {
  await contagemAberta(tx, p.countId);
  await tx.stockCount.update({ where: { id: p.countId }, data: { status: "CANCELADA" } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_CONTAGEM_CANCELADA", targetType: "StockCount", targetId: p.countId });
}

export async function listarContagens(tx: Tx) {
  const cs = await tx.stockCount.findMany({ orderBy: { number: "desc" }, take: 40, include: { location: true, _count: { select: { lines: true } } } });
  return cs.map((c) => ({ id: c.id, numero: c.number, status: c.status, local: c.location.name, categoria: c.category, aberta: isoDia(c.createdAt), itens: c._count.lines }));
}
