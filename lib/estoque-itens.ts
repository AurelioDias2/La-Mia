import { Prisma, StockItemType, StockUnit } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import {
  atualizarBusca, dataOperacional, erro, escolherLocal, localPadrao, proximoCodigoInterno, saldosDosItens, saldoVazio, variacoesDeCodigo, aplicarMovimentos, type Saldo, type Tx,
} from "@/lib/estoque-core";
import { D, ZERO, normalizarBusca } from "@/lib/estoque-unidades";

/** O código já existe em outro item: a tela abre a ficha desse item em vez de cadastrar de novo. */
export class CodigoExistenteError extends RegraDeliveryError {
  constructor(public itemId: string, public itemNome: string, codigo: string) {
    super("CODIGO_EXISTENTE", `O código ${codigo} já está cadastrado em “${itemNome}”.`);
  }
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
  const interno = await proximoCodigoInterno(tx);
  const item = await tx.stockItem.create({
    data: {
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

export type EdicaoItem = Partial<Omit<NovoItem, "userId" | "saldoInicial" | "sourceId" | "codigos">> & { active?: boolean };

export async function editarItem(tx: Tx, itemId: string, userId: string, nivelGestor: boolean, p: EdicaoItem) {
  const atual = await tx.stockItem.findUnique({ where: { id: itemId } });
  if (!atual) throw erro("NAO_ENCONTRADO", "Item não encontrado.");
  // Mínimo, custo e configurações de lote/compra são do Gestor: o servidor recusa mesmo que a tela mande.
  const mexeEmGestao = [p.costCents, p.minQty, p.targetQty, p.safetyQty, p.trackLots, p.controlled, p.supplierId].some((v) => v !== undefined);
  if (mexeEmGestao && !nivelGestor) throw erro("SO_GESTOR", "Só o Gestor muda mínimo, custo, estoque-alvo e controle de lote.");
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
    exatos = porCodigo.map((c) => c.itemId);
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
  return {
    item: { ...itemParaLinha({ ...it, photo: it.photo }, s, verCustos), aliases: it.aliases, targetQty: it.targetQty?.toString() ?? null, safetyQty: it.safetyQty?.toString() ?? null, preferredSupplierId: it.preferredSupplierId, receitaId: it.recipeAsProduct?.id ?? null,
      codes: it.codes.map((c) => ({ id: c.id, code: c.code, kind: c.kind })) },
    embalagens: it.packagings.map((p) => ({ id: p.id, name: p.name, quantity: p.quantity.toString() })),
    fornecedores: it.supplierItems.map((x) => ({ supplierId: x.supplierId, nome: x.supplier.name, preferido: x.preferred, precoCents: verCustos ? x.priceCents : null, prazoDias: x.leadTimeDays ?? x.supplier.leadTimeDays, embalagem: x.packaging?.name ?? null })),
    locais: locais.map((l) => ({ id: l.id, name: l.name, fisico: (s.porLocal.find((p) => p.locationId === l.id)?.fisico ?? ZERO).toString(), utilizavel: (s.porLocal.find((p) => p.locationId === l.id)?.utilizavel ?? ZERO).toString() })),
    lotes: it.lots.map((l) => {
      const saldo = porLote.filter((g) => g.lotId === l.id).reduce((a, g) => a.add(g._sum.quantity ?? ZERO), ZERO);
      const vencido = !!l.expiresAt && l.expiresAt < hoje;
      return { id: l.id, code: l.code, expiresAt: l.expiresAt ? l.expiresAt.toISOString().slice(0, 10) : null, status: l.status, vencido, saldo: saldo.toString() };
    }).filter((l) => !D(l.saldo).isZero()),
    historico: hist.map((h) => ({
      id: h.id, kind: h.kind, quantity: h.quantity.toString(), reason: h.reason, note: h.note, origin: h.origin, local: h.location.name, lote: h.lot?.code ?? null,
      dataOperacional: h.operationalDate.toISOString().slice(0, 10), registradoEm: h.createdAt.toISOString(), usuario: h.userId ? users.get(h.userId) ?? "?" : "sistema",
      refType: h.refType, refId: h.refId, estornado: !!h.reversedBy, ehEstorno: !!h.reverses, custoCents: verCustos ? h.costCents : null,
    })),
  };
}

export { localPadrao };
