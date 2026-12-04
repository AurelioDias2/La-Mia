import { Prisma, StockItemType, StockUnit } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { classificar, resumoDosLotes, pendenciasDosItens } from "@/lib/estoque-situacao";
import {
  atualizarBusca, dataOperacional, validadeEfetiva, erro, escolherLocal, localPadrao, proximoCodigoInterno, saldosDosItens, saldoVazio, variacoesDeCodigo, aplicarMovimentos, type Saldo, type Tx,
} from "@/lib/estoque-core";
import { D, ZERO, normalizarBusca } from "@/lib/estoque-unidades";
import { chegadasPendentes } from "@/lib/estoque-compras";

/** O código já existe em outro item: a tela abre a ficha desse item em vez de cadastrar de novo. */
export class CodigoExistenteError extends RegraDeliveryError {
  constructor(public itemId: string, public itemNome: string, codigo: string) {
    super("CODIGO_EXISTENTE", `O código ${codigo} já está cadastrado em “${itemNome}”.`);
  }
}

/** Já existe item com esse nome (ou parecido): a tela mostra o existente em vez de cadastrar de novo. */
export class ItemParecidoError extends RegraDeliveryError {
  constructor(public itemId: string, public itemNome: string) {
    super("ITEM_PARECIDO", `Já existe um item chamado “${itemNome}”. Se é o mesmo produto, use ele; se é outro, confirme que quer cadastrar assim mesmo.`);
  }
}

/** Itens com nome igual ou parecido (sem acento, qualquer ordem de palavras): evita o mesmo produto cadastrado duas vezes. */
export async function itensParecidos(tx: Tx, nome: string, ignorarId?: string) {
  const norm = normalizarBusca(nome);
  const palavras = norm.split(" ").filter((w) => w.length >= 3);
  if (!norm) return [];
  const cand = await tx.stockItem.findMany({ where: { ...(ignorarId ? { id: { not: ignorarId } } : {}), OR: [{ searchText: { contains: norm } }, ...palavras.slice(0, 3).map((w) => ({ searchText: { contains: w } }))] }, select: { id: true, name: true, internalCode: true, active: true, unit: true }, take: 40 });
  return cand
    .map((c) => ({ ...c, igual: normalizarBusca(c.name) === norm, pontos: palavras.filter((w) => normalizarBusca(c.name).includes(w)).length }))
    .filter((c) => c.igual || c.pontos >= Math.min(2, palavras.length))
    .sort((a, b) => Number(b.igual) - Number(a.igual) || b.pontos - a.pontos).slice(0, 5);
}

const limparCodigo = (c: string) => c.trim().replace(/\s+/g, "");

export type NovoItem = {
  userId: string;
  name: string;
  type: StockItemType;
  unit: StockUnit;
  category?: string | null;
  aliases?: string[];
  codigos?: { code: string; kind?: string }[];
  costCents?: number | null;
  minQty?: Prisma.Decimal | null;
  targetQty?: Prisma.Decimal | null;
  safetyQty?: Prisma.Decimal | null;
  controlled?: boolean;
  trackLots?: boolean;
  supplierId?: string | null;
  packagings?: { name: string; quantity: Prisma.Decimal }[];
  variantOfId?: string | null;
  sourceId?: string | null;
  subcategory?: string | null;
  brand?: string | null;
  description?: string | null;
  notes?: string | null;
  storageCondition?: string | null;
  shelfLifeAfterOpeningDays?: number | null;
  maxQty?: Prisma.Decimal | null;
  criticalQty?: Prisma.Decimal | null;
  leadTimeDays?: number | null;
  defaultLocationId?: string | null;
  /** Já existe item com esse nome: só cria de novo se a pessoa confirmar que é outro produto. */
  permitirNomeIgual?: boolean;
  saldoInicial?: { quantity: Prisma.Decimal; locationId?: string | null; lotCode?: string | null; expiresAt?: Date | null } | null;
};

/** Procura um item pelo código lido/digitado (EAN, interno, de fornecedor), tolerando zero à esquerda. */
export async function itemPorCodigo(tx: Tx, codigo: string) {
  const achado = await tx.stockItemCode.findFirst({ where: { code: { in: variacoesDeCodigo(limparCodigo(codigo)) } }, include: { item: true } });
  return achado?.item ?? null;
}

export async function criarItem(tx: Tx, p: NovoItem) {
  const nome = p.name.trim();
  if (nome.length < 2) throw erro("NOME_OBRIGATORIO", "Informe o nome do item.");
  const codigos = [...new Map((p.codigos ?? []).map((c) => [limparCodigo(c.code), c.kind ?? "EAN"])).entries()].filter(([c]) => c);
  for (const [c] of codigos) {
    const ja = await itemPorCodigo(tx, c);
    if (ja) throw new CodigoExistenteError(ja.id, ja.name, c);
  }
  if (p.sourceId) {
    const ja = await tx.stockItem.findUnique({ where: { sourceId: p.sourceId } });
    if (ja) throw new CodigoExistenteError(ja.id, ja.name, p.sourceId);
  }
  if (!p.permitirNomeIgual) {
    const parecidos = await itensParecidos(tx, nome);
    const igual = parecidos.find((x) => x.igual);
    if (igual) throw new ItemParecidoError(igual.id, igual.name);
  }
  const interno = await proximoCodigoInterno(tx);
  const item = await tx.stockItem.create({
    data: {
      subcategory: p.subcategory?.trim() || null, brand: p.brand?.trim() || null, description: p.description?.trim() || null, notes: p.notes?.trim() || null,
      storageCondition: p.storageCondition?.trim() || null, shelfLifeAfterOpeningDays: p.shelfLifeAfterOpeningDays ?? null, maxQty: p.maxQty ?? null, criticalQty: p.criticalQty ?? null,
      leadTimeDays: p.leadTimeDays ?? null, defaultLocationId: p.defaultLocationId ?? null,
      internalCode: interno, name: nome, type: p.type, unit: p.unit, category: p.category?.trim() || null,
      aliases: (p.aliases ?? []).map((a) => a.trim()).filter(Boolean), costCents: p.costCents ?? null,
      minQty: p.minQty ?? null, targetQty: p.targetQty ?? null, safetyQty: p.safetyQty ?? null,
      controlled: p.controlled ?? true, trackLots: p.trackLots ?? false, sourceId: p.sourceId ?? null,
      variantOfId: p.variantOfId ?? null, preferredSupplierId: p.supplierId ?? null,
      codes: { create: [{ code: interno, kind: "INTERNO" }, ...codigos.map(([code, kind]) => ({ code, kind }))] },
      packagings: { create: (p.packagings ?? []).filter((x) => x.name.trim() && x.quantity.gt(0)).map((x) => ({ name: x.name.trim(), quantity: x.quantity })) },
    },
  });
  if (p.supplierId) await tx.stockSupplierItem.create({ data: { supplierId: p.supplierId, itemId: item.id, preferred: true, priceCents: p.costCents ?? null } });
  await atualizarBusca(tx, item.id);
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_ITEM_CRIADO", targetType: "StockItem", targetId: item.id, metadata: { nome, interno } });
  if (p.saldoInicial && p.saldoInicial.quantity.gt(0) && item.controlled) {
    const loc = await escolherLocal(tx, p.saldoInicial.locationId);
    await aplicarMovimentos(tx, [{
      itemId: item.id, locationId: loc.id, quantity: p.saldoInicial.quantity, kind: "ENTRADA", reason: "SALDO_INICIAL", operationalDate: dataOperacional(), userId: p.userId,
      lotCode: p.saldoInicial.lotCode, expiresAt: p.saldoInicial.expiresAt, refType: "SALDO_INICIAL", refId: item.id, idempotencyKey: `saldo-inicial:${item.id}`,
    }]);
  }
  return item;
}

export type EdicaoItem = Partial<Omit<NovoItem, "userId" | "saldoInicial" | "sourceId" | "codigos" | "permitirNomeIgual">> & { active?: boolean };

export async function editarItem(tx: Tx, itemId: string, userId: string, nivelGestor: boolean, p: EdicaoItem) {
  const atual = await tx.stockItem.findUnique({ where: { id: itemId } });
  if (!atual) throw erro("NAO_ENCONTRADO", "Item não encontrado.");
  // Mínimo, custo e configurações de lote/compra são do Gestor: o servidor recusa mesmo que a tela mande.
  const mexeEmGestao = [p.costCents, p.minQty, p.targetQty, p.safetyQty, p.trackLots, p.controlled, p.supplierId, p.maxQty, p.criticalQty, p.leadTimeDays, p.shelfLifeAfterOpeningDays].some((v) => v !== undefined);
  if (mexeEmGestao && !nivelGestor) throw erro("SO_GESTOR", "Só o Gestor muda mínimo, máximo, custo, estoque-alvo, prazo de entrega e controle de lote.");
  // Item já movimentado é “consolidado”: o histórico aponta pra ele, então nome/tipo/unidade/categoria só o Gestor muda.
  if (!nivelGestor && (p.name !== undefined || p.type !== undefined || p.unit !== undefined || p.category !== undefined)) {
    const mov = await tx.stockMovement.count({ where: { itemId } });
    if (mov > 0 && ((p.name !== undefined && p.name.trim() !== atual.name) || (p.type !== undefined && p.type !== atual.type) || (p.unit !== undefined && p.unit !== atual.unit) || (p.category !== undefined && (p.category?.trim() || null) !== atual.category))) {
      throw erro("SO_GESTOR", "Esse item já tem movimentações: só o Gestor muda nome, tipo, unidade ou categoria (peça a ele).");
    }
  }
  const data: Prisma.StockItemUpdateInput = {};
  if (p.name !== undefined) data.name = p.name.trim();
  if (p.type) data.type = p.type;
  if (p.unit && p.unit !== atual.unit) {
    const mov = await tx.stockMovement.count({ where: { itemId } });
    if (mov > 0) throw erro("UNIDADE_TRAVADA", "Esse item já tem movimentos: a unidade de estoque não pode mudar. Use apresentações de compra (ex.: saco 25 kg).");
    data.unit = p.unit;
  }
  if (p.category !== undefined) data.category = p.category?.trim() || null;
  if (p.aliases) data.aliases = p.aliases.map((a) => a.trim()).filter(Boolean);
  if (p.costCents !== undefined) data.costCents = p.costCents;
  if (p.minQty !== undefined) data.minQty = p.minQty;
  if (p.targetQty !== undefined) data.targetQty = p.targetQty;
  if (p.safetyQty !== undefined) data.safetyQty = p.safetyQty;
  if (p.controlled !== undefined) data.controlled = p.controlled;
  if (p.trackLots !== undefined) data.trackLots = p.trackLots;
  if (p.active !== undefined) data.active = p.active;
  if (p.subcategory !== undefined) data.subcategory = p.subcategory?.trim() || null;
  if (p.brand !== undefined) data.brand = p.brand?.trim() || null;
  if (p.description !== undefined) data.description = p.description?.trim() || null;
  if (p.notes !== undefined) data.notes = p.notes?.trim() || null;
  if (p.storageCondition !== undefined) data.storageCondition = p.storageCondition?.trim() || null;
  if (p.shelfLifeAfterOpeningDays !== undefined) data.shelfLifeAfterOpeningDays = p.shelfLifeAfterOpeningDays;
  if (p.maxQty !== undefined) data.maxQty = p.maxQty;
  if (p.criticalQty !== undefined) data.criticalQty = p.criticalQty;
  if (p.leadTimeDays !== undefined) data.leadTimeDays = p.leadTimeDays;
  if (p.defaultLocationId !== undefined) data.defaultLocationId = p.defaultLocationId;
  if (p.supplierId !== undefined) data.preferredSupplier = p.supplierId ? { connect: { id: p.supplierId } } : { disconnect: true };
  await tx.stockItem.update({ where: { id: itemId }, data });
  if (p.packagings) {
    await tx.stockPackaging.deleteMany({ where: { itemId, purchaseLines: { none: {} }, supplierItems: { none: {} } } });
    for (const x of p.packagings.filter((x) => x.name.trim() && x.quantity.gt(0))) {
      await tx.stockPackaging.upsert({ where: { itemId_name: { itemId, name: x.name.trim() } }, update: { quantity: x.quantity }, create: { itemId, name: x.name.trim(), quantity: x.quantity } });
    }
  }
  await atualizarBusca(tx, itemId);
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_ITEM_EDITADO", targetType: "StockItem", targetId: itemId, metadata: { campos: Object.keys(p) } });
}

export async function adicionarCodigo(tx: Tx, itemId: string, userId: string, codigo: string, kind = "EAN") {
  const c = limparCodigo(codigo);
  if (!c) throw erro("CODIGO_VAZIO", "Digite ou leia o código.");
  const ja = await itemPorCodigo(tx, c);
  if (ja) throw new CodigoExistenteError(ja.id, ja.name, c);
  await tx.stockItemCode.create({ data: { itemId, code: c, kind } });
  await atualizarBusca(tx, itemId);
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_CODIGO_ADICIONADO", targetType: "StockItem", targetId: itemId, metadata: { codigo: c } });
}

export async function removerCodigo(tx: Tx, itemId: string, userId: string, codeId: string) {
  const c = await tx.stockItemCode.findFirst({ where: { id: codeId, itemId } });
  if (!c) throw erro("NAO_ENCONTRADO", "Código não encontrado.");
  if (c.kind === "INTERNO") throw erro("CODIGO_INTERNO", "O código interno não pode ser removido.");
  await tx.stockItemCode.delete({ where: { id: codeId } });
  await atualizarBusca(tx, itemId);
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_CODIGO_REMOVIDO", targetType: "StockItem", targetId: itemId, metadata: { codigo: c.code } });
}

// ---------------------------------------------------------------------------
// Busca e listagem
// ---------------------------------------------------------------------------

export type FiltrosItens = {
  q?: string | null;
  type?: StockItemType | null;
  category?: string | null;
  supplierId?: string | null;
  locationId?: string | null;
  ativo?: "ATIVOS" | "INATIVOS" | "TODOS";
  zerados?: boolean;
  abaixoMinimo?: boolean;
  limite?: number;
};

export type ItemLinha = {
  id: string; internalCode: string; name: string; type: StockItemType; unit: StockUnit; category: string | null; active: boolean; controlled: boolean; trackLots: boolean;
  temFoto: boolean; codigos: string[]; fornecedor: string | null; minQty: string | null; costCents: number | null;
  fisico: string; utilizavel: string; reservado: string; disponivel: string; indisponivel: string;
  zerado: boolean; abaixoMinimo: boolean; codigoExato?: boolean;
};

export function itemParaLinha(it: Prisma.StockItemGetPayload<{ include: { codes: true; preferredSupplier: true; photo: { select: { id: true } } } }>, s: Saldo, verCustos: boolean): ItemLinha {
  const min = it.minQty;
  return {
    id: it.id, internalCode: it.internalCode, name: it.name, type: it.type, unit: it.unit, category: it.category, active: it.active, controlled: it.controlled, trackLots: it.trackLots,
    temFoto: !!it.photo, codigos: it.codes.map((c) => c.code), fornecedor: it.preferredSupplier?.name ?? null, minQty: min?.toString() ?? null, costCents: verCustos ? it.costCents : null,
    fisico: s.fisico.toString(), utilizavel: s.utilizavel.toString(), reservado: s.reservado.toString(), disponivel: s.disponivel.toString(), indisponivel: s.indisponivel.toString(),
    zerado: it.controlled && s.disponivel.lte(0), abaixoMinimo: it.controlled && !!min && s.disponivel.lte(min),
  };
}

const incluirLinha = { codes: true, preferredSupplier: true, photo: { select: { id: true } } } as const;

/**
 * Busca por nome, apelido, código interno ou código de barras — sem acento e em qualquer ordem de palavras.
 * Código exato vem primeiro (o leitor de código de barras cai direto no item certo).
 */
export async function buscarItens(tx: Tx, f: FiltrosItens, verCustos: boolean): Promise<ItemLinha[]> {
  const where: Prisma.StockItemWhereInput = {};
  if (f.ativo !== "TODOS") where.active = f.ativo === "INATIVOS" ? false : true;
  if (f.type) where.type = f.type;
  if (f.category) where.category = f.category;
  if (f.supplierId) where.OR = [{ preferredSupplierId: f.supplierId }, { supplierItems: { some: { supplierId: f.supplierId } } }];
  const termo = f.q?.trim() ?? "";
  let exatos: string[] = [];
  if (termo) {
    const porCodigo = await tx.stockItemCode.findMany({ where: { code: { in: variacoesDeCodigo(limparCodigo(termo)) } }, select: { itemId: true } });
    // também acha pelo código do lote (“L77”): quem lê a etiqueta cai no item certo
    const porLote = termo.length >= 2 ? await tx.stockLot.findMany({ where: { code: { equals: termo, mode: "insensitive" } }, select: { itemId: true } }) : [];
    exatos = [...porCodigo.map((c) => c.itemId), ...porLote.map((l) => l.itemId)];
    const palavras = normalizarBusca(termo).split(" ").filter(Boolean);
    const porTexto: Prisma.StockItemWhereInput = { AND: palavras.map((w) => ({ searchText: { contains: w } })) };
    where.AND = [{ OR: [{ id: { in: exatos } }, porTexto] }];
  }
  const itens = await tx.stockItem.findMany({ where, include: incluirLinha, orderBy: { name: "asc" }, take: f.zerados || f.abaixoMinimo || f.locationId ? undefined : (f.limite ?? 200) });
  const saldos = await saldosDosItens(tx, itens.map((i) => i.id), f.locationId ?? undefined);
  let linhas = itens.map((i) => ({ ...itemParaLinha(i, saldos.get(i.id) ?? saldoVazio(), verCustos), codigoExato: exatos.includes(i.id) }));
  if (f.locationId) linhas = linhas.filter((l) => !D(l.fisico).isZero() || !f.zerados);
  if (f.zerados) linhas = linhas.filter((l) => l.zerado);
  if (f.abaixoMinimo) linhas = linhas.filter((l) => l.abaixoMinimo);
  linhas.sort((a, b) => Number(!!b.codigoExato) - Number(!!a.codigoExato));
  return linhas.slice(0, f.limite ?? 200);
}

/** Ficha completa do item: saldos por local, lotes, códigos, fornecedores e histórico recente. */
export async function fichaDoItem(tx: Tx, itemId: string, verCustos: boolean, limiteHistorico = 60) {
  const it = await tx.stockItem.findUnique({
    where: { id: itemId },
    include: { codes: true, preferredSupplier: true, photo: { select: { id: true } }, packagings: true, supplierItems: { include: { supplier: true, packaging: true } }, lots: { orderBy: [{ expiresAt: "asc" }] }, recipeAsProduct: true },
  });
  if (!it) return null;
  const s = (await saldosDosItens(tx, [itemId])).get(itemId) ?? saldoVazio();
  const locais = await tx.stockLocation.findMany({ orderBy: { name: "asc" } });
  const porLote = await tx.stockMovement.groupBy({ by: ["lotId", "locationId"], where: { itemId }, _sum: { quantity: true } });
  const hist = await tx.stockMovement.findMany({ where: { itemId }, orderBy: { createdAt: "desc" }, take: limiteHistorico, include: { location: true, lot: true, reverses: { select: { id: true } }, reversedBy: { select: { id: true } } } });
  const users = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(hist.map((h) => h.userId).filter((x): x is string => !!x))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  const hoje = dataOperacional();
  const [ultEntrada, ultSaida, bloqueadoSaldo, transito, resumo] = await Promise.all([
    tx.stockMovement.findFirst({ where: { itemId, kind: "ENTRADA", reversedBy: null }, orderBy: { createdAt: "desc" }, select: { createdAt: true, quantity: true } }),
    tx.stockMovement.findFirst({ where: { itemId, kind: { in: ["SAIDA", "PRODUCAO_CONSUMO"] }, reversedBy: null }, orderBy: { createdAt: "desc" }, select: { createdAt: true, quantity: true } }),
    Promise.resolve(s.indisponivel),
    chegadasPendentes(tx, [itemId]),
    resumoDosLotes(tx, [itemId]),
  ]);
  const emTransito = (transito.get(itemId) ?? []).reduce((a, c) => a.add(c.pendente), ZERO);
  const situacao = it.controlled ? classificar({ disponivel: s.disponivel, min: it.minQty, max: it.maxQty, critico: it.criticalQty }) : null;
  const pend = (await pendenciasDosItens(tx, [it], new Map(), resumo)).get(itemId) ?? [];
  const custoRef = it.avgCostCents ?? it.costCents;
  return {
    detalhes: {
      subcategory: it.subcategory, brand: it.brand, description: it.description, notes: it.notes, storageCondition: it.storageCondition, shelfLifeAfterOpeningDays: it.shelfLifeAfterOpeningDays,
      maxQty: it.maxQty?.toString() ?? null, criticalQty: it.criticalQty?.toString() ?? null, leadTimeDays: it.leadTimeDays, defaultLocationId: it.defaultLocationId, defaultLocation: it.defaultLocationId ? (await tx.stockLocation.findUnique({ where: { id: it.defaultLocationId }, select: { name: true } }))?.name ?? null : null,
      situacao, pendencias: pend, bloqueado: bloqueadoSaldo.toString(), emTransito: emTransito.toString(), proximaValidade: resumo.get(itemId)?.proximaValidade ?? null,
      ultimaEntrada: ultEntrada ? { quando: ultEntrada.createdAt.toISOString(), quantidade: ultEntrada.quantity.toString() } : null, ultimaSaida: ultSaida ? { quando: ultSaida.createdAt.toISOString(), quantidade: ultSaida.quantity.abs().toString() } : null,
      custoMedioCents: verCustos ? it.avgCostCents : null, ultimoCustoCents: verCustos ? it.lastCostCents : null, valorEmEstoqueCents: verCustos && custoRef != null ? s.utilizavel.mul(custoRef).round().toNumber() : null,
    },
    item: { ...itemParaLinha({ ...it, photo: it.photo }, s, verCustos), aliases: it.aliases, targetQty: it.targetQty?.toString() ?? null, safetyQty: it.safetyQty?.toString() ?? null, preferredSupplierId: it.preferredSupplierId, receitaId: it.recipeAsProduct?.id ?? null,
      codes: it.codes.map((c) => ({ id: c.id, code: c.code, kind: c.kind })) },
    embalagens: it.packagings.map((p) => ({ id: p.id, name: p.name, quantity: p.quantity.toString() })),
    fornecedores: it.supplierItems.map((x) => ({ supplierId: x.supplierId, nome: x.supplier.name, preferido: x.preferred, precoCents: verCustos ? x.priceCents : null, prazoDias: x.leadTimeDays ?? x.supplier.leadTimeDays, embalagem: x.packaging?.name ?? null })),
    locais: locais.map((l) => ({ id: l.id, name: l.name, fisico: (s.porLocal.find((p) => p.locationId === l.id)?.fisico ?? ZERO).toString(), utilizavel: (s.porLocal.find((p) => p.locationId === l.id)?.utilizavel ?? ZERO).toString() })),
    lotes: it.lots.map((l) => {
      const saldo = porLote.filter((g) => g.lotId === l.id).reduce((a, g) => a.add(g._sum.quantity ?? ZERO), ZERO);
      const v = validadeEfetiva(l);
      const vencido = !!v && v < hoje;
      return { id: l.id, code: l.code, expiresAt: l.expiresAt ? l.expiresAt.toISOString().slice(0, 10) : null, validadeEfetiva: v ? v.toISOString().slice(0, 10) : null, aberta: !!l.openedAt, abertaEm: l.openedAt ? l.openedAt.toISOString().slice(0, 10) : null, sublote: !!l.parentLotId, fornecedor: l.supplierName, status: l.status, vencido, saldo: saldo.toString() };
    }).filter((l) => !D(l.saldo).isZero()),
    historico: hist.map((h) => ({
      id: h.id, kind: h.kind, quantity: h.quantity.toString(), reason: h.reason, note: h.note, origin: h.origin, local: h.location.name, lote: h.lot?.code ?? null,
      dataOperacional: h.operationalDate.toISOString().slice(0, 10), registradoEm: h.createdAt.toISOString(), usuario: h.userId ? users.get(h.userId) ?? "?" : "sistema",
      refType: h.refType, refId: h.refId, estornado: !!h.reversedBy, ehEstorno: !!h.reverses, custoCents: verCustos ? h.costCents : null,
    })),
  };
}

export { localPadrao };
