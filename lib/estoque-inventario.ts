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

export const TIPOS_CONTAGEM = ["GERAL", "PARCIAL", "ROTATIVA"] as const;
export type TipoContagem = (typeof TIPOS_CONTAGEM)[number];
export const ROTULO_TIPO_CONTAGEM: Record<string, string> = { GERAL: "Geral", PARCIAL: "Parcial", ROTATIVA: "Rotativa" };
const ROTATIVA_PADRAO = 20;

/** Quando cada item foi contado pela última vez nesse local (contagens canceladas não valem). Quem nunca foi contado fica de fora do mapa. */
async function ultimaContagemPorItem(tx: Tx, locationId: string, itemIds: string[]) {
  const linhas = await tx.stockCountLine.findMany({
    where: { itemId: { in: itemIds }, countedQty: { not: null }, count: { locationId, status: { not: "CANCELADA" } } },
    select: { itemId: true, countedAt: true, count: { select: { createdAt: true } } },
  });
  const mapa = new Map<string, number>();
  for (const l of linhas) {
    const t = (l.countedAt ?? l.count.createdAt).getTime();
    if (t > (mapa.get(l.itemId) ?? 0)) mapa.set(l.itemId, t);
  }
  return mapa;
}

/**
 * Abre uma contagem.
 *  - GERAL: todos os itens controlados (ou os de uma categoria).
 *  - PARCIAL: só os itens escolhidos (ou uma categoria).
 *  - ROTATIVA: os N itens que estão há mais tempo sem contagem (os nunca contados primeiro) — roda o estoque aos poucos.
 * `blind`: quem conta não vê o saldo do sistema (só o Gestor vê), pra não "contar o que o sistema diz".
 */
export async function abrirContagem(tx: Tx, p: { userId: string; locationId?: string | null; category?: string | null; blind?: boolean; kind?: TipoContagem; itemIds?: string[] | null; quantidade?: number | null }) {
  const loc = await escolherLocal(tx, p.locationId);
  const kind: TipoContagem = p.kind ?? (p.itemIds?.length ? "PARCIAL" : "GERAL");
  const category = p.category?.trim() || null;
  if (kind === "PARCIAL" && !p.itemIds?.length && !category) throw erro("ESCOLHA_ITENS", "Escolha quais itens contar (ou uma categoria).");
  const quantidadeRotativa = Math.floor(p.quantidade ?? ROTATIVA_PADRAO);
  if (kind === "ROTATIVA" && (!Number.isFinite(quantidadeRotativa) || quantidadeRotativa < 1 || quantidadeRotativa > 200)) throw erro("QUANTIDADE_INVALIDA", "Escolha de 1 a 200 itens para a contagem rotativa.");
  const aberta = await tx.stockCount.findFirst({ where: { locationId: loc.id, status: { in: ["ABERTA", "EM_REVISAO"] }, category, kind } });
  if (aberta) throw erro("CONTAGEM_ABERTA", `Já existe a contagem #${aberta.number} (${ROTULO_TIPO_CONTAGEM[kind].toLowerCase()}) aberta para esse local${category ? " e categoria" : ""}. Termine ou cancele antes de abrir outra.`);
  const base = await tx.stockItem.findMany({
    where: { active: true, controlled: true, ...(category ? { category } : {}), ...(kind === "PARCIAL" && p.itemIds?.length ? { id: { in: p.itemIds } } : {}) },
    select: { id: true, name: true }, orderBy: { name: "asc" },
  });
  let itens = base;
  if (kind === "ROTATIVA") {
    const n = quantidadeRotativa;
    const ultimas = await ultimaContagemPorItem(tx, loc.id, base.map((i) => i.id));
    itens = [...base].sort((x, y) => (ultimas.get(x.id) ?? 0) - (ultimas.get(y.id) ?? 0) || x.name.localeCompare(y.name, "pt-BR")).slice(0, n);
  }
  if (!itens.length) throw erro("SEM_ITENS", "Não há itens para contar nessa seleção.");
  const saldo = await saldoNoLocal(tx, itens.map((i) => i.id), loc.id);
  const c = await tx.stockCount.create({
    data: { locationId: loc.id, category, kind, blind: !!p.blind, createdById: p.userId, lines: { create: itens.map((i) => ({ itemId: i.id, expectedQty: saldo(i.id) })) } },
  });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_CONTAGEM_ABERTA", targetType: "StockCount", targetId: c.id, metadata: { numero: c.number, tipo: kind, cega: !!p.blind, itens: itens.length } });
  return c;
}

async function contagemAberta(tx: Tx, countId: string) {
  const c = await tx.stockCount.findUnique({ where: { id: countId } });
  if (!c) throw erro("NAO_ENCONTRADA", "Contagem não encontrada.");
  if (!["ABERTA", "EM_REVISAO"].includes(c.status)) throw erro("CONTAGEM_ENCERRADA", "Essa contagem já foi encerrada.");
  return c;
}

/**
 * Anota o que foi contado de um item. Contar de novo substitui a contagem e atualiza a base (resolve o "saldo mudou"),
 * mas a PRIMEIRA contagem (e o saldo daquele momento) fica guardada — é ela que mede a acurácia do inventário.
 * Em contagem cega, quem conta não pode "chutar até bater": só recontar quando o Gestor pedir.
 */
export async function contarItem(tx: Tx, p: { countId: string; itemId: string; quantity: Prisma.Decimal; userId?: string | null; gestor?: boolean }) {
  const c = await contagemAberta(tx, p.countId);
  if (p.quantity.lt(0)) throw erro("QUANTIDADE_INVALIDA", "A contagem não pode ser negativa.");
  const linha = await tx.stockCountLine.findUnique({ where: { countId_itemId: { countId: p.countId, itemId: p.itemId } } });
  if (!linha) throw erro("ITEM_FORA_DA_CONTAGEM", "Esse item não faz parte dessa contagem.");
  if (c.blind && linha.countedQty !== null && !linha.recountAsked && !linha.needsRecount && !p.gestor) throw erro("JA_CONTADO", "Esse item já foi contado. Se precisar contar de novo, peça ao Gestor para liberar a recontagem.");
  if (linha.approved) throw erro("JA_AJUSTADO", "Esse item já foi ajustado nessa contagem.");
  const atual = (await saldoNoLocal(tx, [p.itemId], c.locationId))(p.itemId);
  const recontagem = linha.countedQty !== null;
  // A base é o saldo no MOMENTO da contagem: se mexerem no estoque depois disso, a revisão avisa e pede recontagem.
  await tx.stockCountLine.update({
    where: { id: linha.id },
    data: {
      countedQty: p.quantity, expectedQty: atual, needsRecount: false, approved: false, recountAsked: false, countedById: p.userId ?? null, countedAt: new Date(),
      ...(recontagem && linha.firstQty === null ? { firstQty: linha.countedQty, firstExpectedQty: linha.expectedQty } : {}),
    },
  });
}

/** O Gestor manda contar de novo os itens com diferença (ou duvidosos). Fica registrado quem pediu. */
export async function pedirRecontagem(tx: Tx, p: { countId: string; userId: string; itemIds: string[] }) {
  const c = await contagemAberta(tx, p.countId);
  const linhas = await tx.stockCountLine.findMany({ where: { countId: c.id, itemId: { in: p.itemIds } }, include: { item: { select: { name: true } } } });
  if (!linhas.length) throw erro("NADA_SELECIONADO", "Marque quais itens precisam ser contados de novo.");
  for (const l of linhas) {
    if (l.countedQty === null) throw erro("SEM_CONTAGEM", `${l.item.name}: ainda não foi contado.`);
    if (l.approved) throw erro("JA_AJUSTADO", `${l.item.name}: já foi ajustado, não dá para recontar.`);
  }
  await tx.stockCountLine.updateMany({ where: { id: { in: linhas.map((l) => l.id) } }, data: { recountAsked: true } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_CONTAGEM_RECONTAGEM_PEDIDA", targetType: "StockCount", targetId: c.id, metadata: { itens: linhas.length } });
  return { pedidos: linhas.length };
}

/** Acurácia = quantos itens a PRIMEIRA contagem achou exatamente o que o sistema dizia. */
export function acuracia(linhas: { countedQty: Prisma.Decimal | null; expectedQty: Prisma.Decimal; firstQty: Prisma.Decimal | null; firstExpectedQty: Prisma.Decimal | null }[]) {
  let contadas = 0, certas = 0;
  for (const l of linhas) {
    if (l.countedQty === null) continue;
    contadas += 1;
    const [contado, esperado] = l.firstQty !== null ? [l.firstQty, l.firstExpectedQty ?? l.expectedQty] : [l.countedQty, l.expectedQty];
    if (contado.equals(esperado)) certas += 1;
  }
  return { contadas, certas, pct: contadas ? Math.round((certas / contadas) * 1000) / 10 : null };
}

export type LinhaRevisao = {
  itemId: string; nome: string; unidade: Unidade; codigo: string; contado: string | null; mudouDuranteContagem: boolean; recontagemPedida: boolean; precisaRecontar: boolean; aprovado: boolean;
  primeiraContagem: string | null;
  // Escondidos (null) de quem conta numa contagem cega.
  esperado: string | null; atual: string | null; diferenca: string | null; movimentosDesdeInicio: { quando: string; quantity: string; motivo: string | null }[];
};

/**
 * Revisão: compara o contado com o saldo ATUAL. Se o saldo mudou desde o início da contagem, mostra os movimentos e pede recontagem.
 * `ocultar` (contagem cega vista por quem não é Gestor): o servidor NÃO manda saldo, diferença nem movimentos — esconder só na tela não bastaria.
 */
export async function revisarContagem(tx: Tx, countId: string, opcoes: { gestor?: boolean } = { gestor: true }) {
  const c = await tx.stockCount.findUnique({ where: { id: countId }, include: { lines: { include: { item: true } }, location: true } });
  if (!c) throw erro("NAO_ENCONTRADA", "Contagem não encontrada.");
  const ocultar = c.blind && !opcoes.gestor;
  const saldo = await saldoNoLocal(tx, c.lines.map((l) => l.itemId), c.locationId);
  const linhas: LinhaRevisao[] = [];
  for (const l of c.lines) {
    const atual = saldo(l.itemId);
    const mudou = !atual.equals(l.expectedQty);
    if (mudou && l.countedQty !== null && !l.needsRecount && c.status !== "APLICADA") await tx.stockCountLine.update({ where: { id: l.id }, data: { needsRecount: true, approved: false } });
    const mudouDepois = mudou && l.countedQty !== null;
    const movs = mudou && !ocultar ? await tx.stockMovement.findMany({ where: { itemId: l.itemId, locationId: c.locationId, createdAt: { gt: c.createdAt } }, orderBy: { createdAt: "asc" } }) : [];
    linhas.push({
      itemId: l.itemId, nome: l.item.name, unidade: l.item.unit as Unidade, codigo: l.item.internalCode, contado: l.countedQty?.toString() ?? null,
      mudouDuranteContagem: mudouDepois, recontagemPedida: l.recountAsked, precisaRecontar: mudouDepois || l.recountAsked, aprovado: l.approved, primeiraContagem: l.firstQty?.toString() ?? null,
      esperado: ocultar ? null : l.expectedQty.toString(), atual: ocultar ? null : atual.toString(),
      diferenca: ocultar || l.countedQty === null ? null : l.countedQty.sub(atual).toString(),
      movimentosDesdeInicio: movs.map((m) => ({ quando: m.createdAt.toISOString(), quantity: m.quantity.toString(), motivo: m.reason })),
    });
  }
  const ac = acuracia(c.lines);
  return {
    id: c.id, numero: c.number, status: c.status, local: c.location.name, categoria: c.category, aberta: c.createdAt.toISOString(), tipo: c.kind, cega: c.blind, linhas,
    contadas: linhas.filter((x) => x.contado !== null).length,
    comDiferenca: ocultar ? null : linhas.filter((x) => x.diferenca !== null && !D(x.diferenca).isZero()).length,
    acuracia: ocultar ? null : ac,
  };
}

/**
 * Aplica SÓ o que o Gestor aprovou: cada diferença vira um movimento de ajuste (com motivo, hora e usuário).
 * Linha com recontagem pendente não pode ser aprovada. Itens não aprovados não mudam.
 */
export async function aplicarContagem(tx: Tx, p: { countId: string; userId: string; aprovar: string[]; encerrar?: boolean }) {
  const c = await contagemAberta(tx, p.countId);
  const rev = await revisarContagem(tx, p.countId, { gestor: true });
  const escolhidas = rev.linhas.filter((l) => p.aprovar.includes(l.itemId));
  if (!escolhidas.length) throw erro("NADA_APROVADO", "Marque quais diferenças você aprova ajustar.");
  for (const l of escolhidas) {
    if (l.contado === null) throw erro("SEM_CONTAGEM", `${l.nome}: ainda não foi contado.`);
    if (l.recontagemPedida) throw erro("RECONTAR", `${l.nome}: a recontagem pedida ainda não foi feita.`);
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
      itemId: l.itemId, locationId: c.locationId, quantity: dif, kind: "AJUSTE_INVENTARIO", reason: "INVENTARIO", note: `Contagem #${c.number}${c.blind ? " (cega)" : ""}: contado ${l.contado}, sistema ${l.atual}`,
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

export async function listarContagens(tx: Tx, opcoes: { gestor?: boolean } = { gestor: true }) {
  const cs = await tx.stockCount.findMany({ orderBy: { number: "desc" }, take: 40, include: { location: true, lines: { select: { countedQty: true, expectedQty: true, firstQty: true, firstExpectedQty: true } } } });
  return cs.map((c) => {
    const ac = acuracia(c.lines);
    return {
      id: c.id, numero: c.number, status: c.status, local: c.location.name, categoria: c.category, aberta: isoDia(c.createdAt), itens: c.lines.length, tipo: c.kind, cega: c.blind, contadas: ac.contadas,
      acuracia: c.blind && !opcoes.gestor ? null : ac.pct,
    };
  });
}
