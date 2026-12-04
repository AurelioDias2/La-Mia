import { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { erro, type Tx } from "@/lib/estoque-core";
import { criarPedido, sugerirCompras } from "@/lib/estoque-compras";
import { ZERO, type Unidade } from "@/lib/estoque-unidades";

// Cotação comparativa: o Gestor anota o preço que cada fornecedor passou (por telefone, WhatsApp, site…); o sistema compara item a item,
// sugere o mais barato (o Gestor pode trocar) e gera UM pedido de compra por fornecedor. Nenhum preço é buscado automaticamente.

export async function criarCotacao(tx: Tx, p: { userId: string; title?: string | null; note?: string | null; itens: { itemId: string; quantity: Prisma.Decimal }[] }) {
  if (!p.itens.length) throw erro("SEM_LINHAS", "Escolha pelo menos um item.");
  const soma = new Map<string, Prisma.Decimal>();
  for (const i of p.itens) {
    if (i.quantity.lte(0)) throw erro("QUANTIDADE_INVALIDA", "A quantidade precisa ser maior que zero.");
    soma.set(i.itemId, (soma.get(i.itemId) ?? ZERO).add(i.quantity));
  }
  const itens = await tx.stockItem.findMany({ where: { id: { in: [...soma.keys()] }, active: true }, select: { id: true } });
  if (itens.length !== soma.size) throw erro("ITEM_INVALIDO", "Algum item não foi encontrado ou está inativo.");
  const q = await tx.stockQuote.create({ data: { title: p.title?.trim() || null, note: p.note?.trim() || null, createdById: p.userId, items: { create: [...soma.entries()].map(([itemId, quantity]) => ({ itemId, quantity })) } } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_COTACAO_CRIADA", targetType: "StockQuote", targetId: q.id, metadata: { numero: q.number, itens: soma.size } });
  return q;
}

/** Cria a cotação já com os itens que o sistema sugere comprar (abaixo do mínimo / ponto de reposição). */
export async function criarCotacaoDaSugestao(tx: Tx, p: { userId: string }) {
  const grupos = await sugerirCompras(tx, false);
  const soma = new Map<string, Prisma.Decimal>();
  for (const g of grupos) for (const i of g.itens) soma.set(i.itemId, (soma.get(i.itemId) ?? ZERO).add(new Prisma.Decimal(i.quantidade)));
  if (!soma.size) throw erro("NADA_A_COMPRAR", "Nenhum item precisa de compra agora.");
  return criarCotacao(tx, { userId: p.userId, title: "Itens abaixo do mínimo", itens: [...soma.entries()].map(([itemId, quantity]) => ({ itemId, quantity })) });
}

async function cotacaoAberta(tx: Tx, id: string) {
  const q = await tx.stockQuote.findUnique({ where: { id } });
  if (!q) throw erro("NAO_ENCONTRADA", "Cotação não encontrada.");
  if (q.status !== "ABERTA") throw erro("COTACAO_ENCERRADA", "Essa cotação já foi encerrada.");
  return q;
}

export async function registrarOferta(tx: Tx, p: { quoteId: string; userId: string; itemId: string; supplierId: string; precoCents: number | null; leadTimeDays?: number | null; note?: string | null }) {
  await cotacaoAberta(tx, p.quoteId);
  if (!p.precoCents || p.precoCents <= 0) throw erro("PRECO_INVALIDO", "Informe o preço por unidade (maior que zero).");
  const item = await tx.stockQuoteItem.findUnique({ where: { quoteId_itemId: { quoteId: p.quoteId, itemId: p.itemId } } });
  if (!item) throw erro("ITEM_FORA_DA_COTACAO", "Esse item não está na cotação.");
  const forn = await tx.stockSupplier.findUnique({ where: { id: p.supplierId } });
  if (!forn || !forn.active) throw erro("FORNECEDOR_INVALIDO", "Fornecedor não encontrado ou inativo.");
  const dados = { unitPriceCents: p.precoCents, leadTimeDays: p.leadTimeDays ?? null, note: p.note?.trim() || null };
  await tx.stockQuoteOffer.upsert({ where: { quoteId_itemId_supplierId: { quoteId: p.quoteId, itemId: p.itemId, supplierId: p.supplierId } }, create: { quoteId: p.quoteId, itemId: p.itemId, supplierId: p.supplierId, ...dados }, update: dados });
}

export async function removerOferta(tx: Tx, p: { quoteId: string; itemId: string; supplierId: string }) {
  await cotacaoAberta(tx, p.quoteId);
  await tx.stockQuoteOffer.deleteMany({ where: p });
  // se o fornecedor escolhido perdeu a oferta, a escolha volta ao automático (mais barato)
  await tx.stockQuoteItem.updateMany({ where: { quoteId: p.quoteId, itemId: p.itemId, chosenSupplierId: p.supplierId }, data: { chosenSupplierId: null } });
}

export async function escolherFornecedor(tx: Tx, p: { quoteId: string; itemId: string; supplierId: string | null }) {
  await cotacaoAberta(tx, p.quoteId);
  if (p.supplierId) {
    const o = await tx.stockQuoteOffer.findUnique({ where: { quoteId_itemId_supplierId: { quoteId: p.quoteId, itemId: p.itemId, supplierId: p.supplierId } } });
    if (!o) throw erro("SEM_OFERTA", "Esse fornecedor não passou preço para esse item.");
  }
  await tx.stockQuoteItem.update({ where: { quoteId_itemId: { quoteId: p.quoteId, itemId: p.itemId } }, data: { chosenSupplierId: p.supplierId } });
}

/** Mais barato; empate vai pro prazo menor, depois pro nome. */
function melhorOferta<T extends { unitPriceCents: number; leadTimeDays: number | null; fornecedor: string }>(ofertas: T[]): T | null {
  return [...ofertas].sort((a, b) => a.unitPriceCents - b.unitPriceCents || (a.leadTimeDays ?? 999) - (b.leadTimeDays ?? 999) || a.fornecedor.localeCompare(b.fornecedor, "pt-BR"))[0] ?? null;
}

export async function obterCotacao(tx: Tx, id: string) {
  const q = await tx.stockQuote.findUnique({ where: { id }, include: { items: true, offers: true } });
  if (!q) throw erro("NAO_ENCONTRADA", "Cotação não encontrada.");
  const itens = new Map((await tx.stockItem.findMany({ where: { id: { in: q.items.map((i) => i.itemId) } }, select: { id: true, name: true, unit: true, lastCostCents: true, avgCostCents: true, costCents: true } })).map((i) => [i.id, i]));
  const forns = new Map((await tx.stockSupplier.findMany({ where: { id: { in: [...new Set(q.offers.map((o) => o.supplierId))] } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
  const todosFornecedores = (await tx.stockSupplier.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }));
  let total = 0, totalReferencia = 0, semOferta = 0, semReferencia = 0;
  const totaisPorFornecedor = new Map<string, { nome: string; total: number; itens: number }>();
  const linhas = q.items.map((qi) => {
    const it = itens.get(qi.itemId);
    const ofertas = q.offers.filter((o) => o.itemId === qi.itemId).map((o) => ({ supplierId: o.supplierId, fornecedor: forns.get(o.supplierId) ?? "?", unitPriceCents: o.unitPriceCents, leadTimeDays: o.leadTimeDays, note: o.note, totalCents: Math.round(o.unitPriceCents * Number(qi.quantity)) }));
    const melhor = melhorOferta(ofertas);
    const escolhida = (qi.chosenSupplierId ? ofertas.find((o) => o.supplierId === qi.chosenSupplierId) : null) ?? melhor;
    const referencia = it?.lastCostCents ?? it?.avgCostCents ?? it?.costCents ?? null; // último preço pago; sem compras, o custo cadastrado
    if (escolhida) { total += escolhida.totalCents; if (referencia !== null) totalReferencia += Math.round(referencia * Number(qi.quantity)); else semReferencia += 1; } else semOferta += 1;
    for (const o of ofertas) { const t = totaisPorFornecedor.get(o.supplierId) ?? { nome: o.fornecedor, total: 0, itens: 0 }; t.total += o.totalCents; t.itens += 1; totaisPorFornecedor.set(o.supplierId, t); }
    return {
      itemId: qi.itemId, nome: it?.name ?? "?", unidade: (it?.unit ?? "UN") as Unidade, quantidade: qi.quantity.toString(), referenciaCents: referencia,
      ofertas, melhorSupplierId: melhor?.supplierId ?? null, escolhidoSupplierId: escolhida?.supplierId ?? null, escolhaManual: !!qi.chosenSupplierId && escolhida?.supplierId === qi.chosenSupplierId,
    };
  });
  const comTodos = [...totaisPorFornecedor.entries()].filter(([, t]) => t.itens === q.items.length).map(([supplierId, t]) => ({ supplierId, ...t }));
  return {
    id: q.id, numero: q.number, titulo: q.title, status: q.status, observacao: q.note, criadaEm: q.createdAt.toISOString(), pedidos: q.orderIds, linhas, fornecedores: todosFornecedores,
    resumo: {
      totalEscolhidoCents: total, semOferta, economiaCents: semReferencia === 0 && semOferta === 0 ? totalReferencia - total : null,
      // quanto custaria comprar TUDO de um fornecedor só (só aparece quem cotou todos os itens)
      tudoNumFornecedor: comTodos.sort((a, b) => a.total - b.total).map((c) => ({ supplierId: c.supplierId, fornecedor: c.nome, totalCents: c.total })),
    },
  };
}

/** Gera um pedido de compra (rascunho) por fornecedor, com o preço da cotação, e fecha a cotação. Todo item precisa ter oferta. */
export async function gerarPedidos(tx: Tx, p: { id: string; userId: string }) {
  await cotacaoAberta(tx, p.id);
  const c = await obterCotacao(tx, p.id);
  const sem = c.linhas.filter((l) => !l.escolhidoSupplierId);
  if (sem.length) throw erro("ITEM_SEM_OFERTA", `Falta preço para: ${sem.map((l) => l.nome).join(", ")}. Anote uma oferta ou tire o item da cotação.`);
  const porFornecedor = new Map<string, { itemId: string; quantity: Prisma.Decimal; unitCostCents: number }[]>();
  for (const l of c.linhas) {
    const o = l.ofertas.find((x) => x.supplierId === l.escolhidoSupplierId)!;
    const arr = porFornecedor.get(o.supplierId) ?? [];
    arr.push({ itemId: l.itemId, quantity: new Prisma.Decimal(l.quantidade), unitCostCents: o.unitPriceCents });
    porFornecedor.set(o.supplierId, arr);
  }
  const ids: string[] = [];
  const numeros: number[] = [];
  for (const [supplierId, linhas] of porFornecedor) {
    const o = await criarPedido(tx, { userId: p.userId, supplierId, notes: `Gerado da cotação #${c.numero}`, linhas });
    ids.push(o.id); numeros.push(o.number);
  }
  await tx.stockQuote.update({ where: { id: p.id }, data: { status: "FECHADA", closedAt: new Date(), orderIds: ids } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_COTACAO_FECHADA", targetType: "StockQuote", targetId: p.id, metadata: { numero: c.numero, pedidos: numeros } });
  return { pedidos: numeros };
}

export async function cancelarCotacao(tx: Tx, p: { id: string; userId: string }) {
  await cotacaoAberta(tx, p.id);
  await tx.stockQuote.update({ where: { id: p.id }, data: { status: "CANCELADA", closedAt: new Date() } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_COTACAO_CANCELADA", targetType: "StockQuote", targetId: p.id });
}

export async function listarCotacoes(tx: Tx) {
  const qs = await tx.stockQuote.findMany({ orderBy: { number: "desc" }, take: 50, include: { _count: { select: { items: true, offers: true } } } });
  return qs.map((q) => ({ id: q.id, numero: q.number, titulo: q.title, status: q.status, criadaEm: q.createdAt.toISOString(), itens: q._count.items, ofertas: q._count.offers, pedidos: q.orderIds.length }));
}
