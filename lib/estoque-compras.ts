import { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { atualizarStatusCompra, dataOperacional, erro, escolherLocal, isoDia, registrarEntrada, saldosDosItens, saldoVazio, type Tx } from "@/lib/estoque-core";
import { D, ZERO, fmtQtd, type Unidade } from "@/lib/estoque-unidades";

// ---------------------------------------------------------------------------
// Fornecedores
// ---------------------------------------------------------------------------

export async function salvarFornecedor(tx: Tx, p: { userId: string; id?: string | null; name: string; contact?: string | null; phone?: string | null; email?: string | null; notes?: string | null; leadTimeDays?: number; active?: boolean; sourceId?: string | null }) {
  const nome = p.name.trim();
  if (nome.length < 2) throw erro("NOME_OBRIGATORIO", "Informe o nome do fornecedor.");
  const dados = { name: nome, contact: p.contact?.trim() || null, phone: p.phone?.trim() || null, email: p.email?.trim() || null, notes: p.notes?.trim() || null, leadTimeDays: p.leadTimeDays ?? 3, ...(p.active === undefined ? {} : { active: p.active }) };
  const dup = await tx.stockSupplier.findFirst({ where: { name: nome, ...(p.id ? { id: { not: p.id } } : {}) } });
  if (dup) throw erro("FORNECEDOR_REPETIDO", `Já existe um fornecedor chamado “${nome}”.`);
  const f = p.id ? await tx.stockSupplier.update({ where: { id: p.id }, data: dados }) : await tx.stockSupplier.create({ data: { ...dados, sourceId: p.sourceId ?? null } });
  await logAudit(tx, { actorId: p.userId, action: p.id ? "ESTOQUE_FORNECEDOR_EDITADO" : "ESTOQUE_FORNECEDOR_CRIADO", targetType: "StockSupplier", targetId: f.id });
  return f;
}

export async function vincularItemFornecedor(tx: Tx, p: { userId: string; supplierId: string; itemId: string; priceCents?: number | null; leadTimeDays?: number | null; packagingId?: string | null; minOrderQty?: Prisma.Decimal | null; preferred?: boolean }) {
  if (p.preferred) {
    await tx.stockSupplierItem.updateMany({ where: { itemId: p.itemId, supplierId: { not: p.supplierId } }, data: { preferred: false } });
    await tx.stockItem.update({ where: { id: p.itemId }, data: { preferredSupplierId: p.supplierId } });
  }
  const dados = { priceCents: p.priceCents ?? null, leadTimeDays: p.leadTimeDays ?? null, packagingId: p.packagingId ?? null, minOrderQty: p.minOrderQty ?? null, preferred: p.preferred ?? false };
  await tx.stockSupplierItem.upsert({ where: { supplierId_itemId: { supplierId: p.supplierId, itemId: p.itemId } }, update: dados, create: { supplierId: p.supplierId, itemId: p.itemId, ...dados } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_FORNECEDOR_VINCULADO", targetType: "StockItem", targetId: p.itemId, metadata: { fornecedor: p.supplierId } });
}

// ---------------------------------------------------------------------------
// Consumo médio e ponto de reposição
// ---------------------------------------------------------------------------

export const DIAS_DA_MEDIA = 30;
const MIN_DIAS_HISTORICO = 7;
const MIN_EVENTOS = 3;
const MOTIVOS_DE_CONSUMO = ["USO_LOJA", "USO_AVULSO", "VENDA_MANUAL", "USO_DIARIO", "EVENTO"];

/**
 * Consumo médio por dia nos últimos 30 dias (saídas de uso/venda/baixa diária + consumo de produção; estornados não contam).
 * Com histórico curto (< 7 dias) ou poucos eventos (< 3) a média não é confiável: marca `dadosInsuficientes`.
 */
export async function consumoMedio(tx: Tx, itemId: string, dias = DIAS_DA_MEDIA) {
  const hoje = dataOperacional();
  const desde = new Date(hoje.getTime() - dias * 86400000);
  const movs = await tx.stockMovement.findMany({
    where: { itemId, operationalDate: { gte: desde }, OR: [{ kind: "PRODUCAO_CONSUMO" }, { kind: "SAIDA", reason: { in: MOTIVOS_DE_CONSUMO } }], reversedBy: null },
    select: { quantity: true },
  });
  const primeiro = await tx.stockMovement.findFirst({ where: { itemId }, orderBy: { createdAt: "asc" }, select: { createdAt: true } });
  const total = movs.reduce((a, m) => a.add(m.quantity.abs()), ZERO);
  const historicoDias = primeiro ? Math.max(1, Math.ceil((Date.now() - primeiro.createdAt.getTime()) / 86400000)) : 0;
  const janela = Math.min(dias, Math.max(1, historicoDias));
  return { porDia: total.div(janela), totalNoPeriodo: total, eventos: movs.length, dias, dadosInsuficientes: historicoDias < MIN_DIAS_HISTORICO || movs.length < MIN_EVENTOS };
}

/** Ponto de reposição = consumo médio por dia × prazo de entrega (dias) + margem de segurança. */
export function pontoDeReposicao(porDia: Prisma.Decimal, prazoDias: number, margem: Prisma.Decimal | null) {
  return porDia.mul(prazoDias).add(margem ?? ZERO);
}

// ---------------------------------------------------------------------------
// Previsão e alertas
// ---------------------------------------------------------------------------

type Chegada = { pedidoNumero: number; fornecedor: string; pendente: Prisma.Decimal; previsto: Date | null; atrasado: boolean };

export async function chegadasPendentes(tx: Tx, itemIds: string[]) {
  const hoje = dataOperacional();
  const linhas = await tx.stockPurchaseLine.findMany({ where: { itemId: { in: itemIds }, order: { status: { in: ["PEDIDO", "PARCIAL"] } } }, include: { order: { include: { supplier: true } } } });
  const mapa = new Map<string, Chegada[]>();
  for (const l of linhas) {
    const pendente = l.orderedQty.sub(l.receivedQty);
    if (pendente.lte(0)) continue;
    const previsto = l.order.expectedAt;
    const lista = mapa.get(l.itemId) ?? [];
    lista.push({ pedidoNumero: l.order.number, fornecedor: l.order.supplier.name, pendente, previsto, atrasado: !!previsto && previsto < hoje });
    mapa.set(l.itemId, lista);
  }
  return mapa;
}

export type Alerta = {
  itemId: string; nome: string; unidade: Unidade; fisico: string; reservado: string; disponivel: string; minimo: string; zerado: boolean; lotesPossiveis: number | null;
  fornecedor: string | null; pedidoAberto: { numero: number; fornecedor: string; pendente: string; previsto: string | null; atrasado: boolean }[]; previsao: string; pontoReposicao: string | null; dadosInsuficientes: boolean; sugestaoCompra: string | null;
};

/**
 * Itens com disponível ≤ mínimo (zerados primeiro). Disponível = utilizável − reservas ativas.
 * Um alerta por item (calculado na hora: sai sozinho quando o saldo passa do mínimo — não existe alerta "esquecido").
 * Previsão = disponível hoje + o que está pedido e dentro do prazo; pedido atrasado é avisado e NÃO entra na conta.
 */
export async function listarAlertas(tx: Tx): Promise<Alerta[]> {
  const itens = await tx.stockItem.findMany({ where: { active: true, controlled: true, minQty: { not: null } }, include: { preferredSupplier: true } });
  if (!itens.length) return [];
  const ids = itens.map((i) => i.id);
  const saldos = await saldosDosItens(tx, ids);
  const chegadas = await chegadasPendentes(tx, ids);
  const linhasReceita = await tx.stockRecipeLine.findMany({ where: { itemId: { in: ids }, version: { recipe: { active: true } } }, include: { version: { include: { recipe: true } } } });
  const alertas: Alerta[] = [];
  for (const it of itens) {
    const s = saldos.get(it.id) ?? saldoVazio();
    const min = it.minQty!;
    if (s.disponivel.gt(min)) continue;
    const cheg = chegadas.get(it.id) ?? [];
    const noPrazo = cheg.filter((c) => !c.atrasado).reduce((a, c) => a.add(c.pendente), ZERO);
    const previsao = s.disponivel.add(noPrazo);
    const usos = linhasReceita.filter((l) => l.itemId === it.id && l.version.version === l.version.recipe.currentVersion);
    const lotes = usos.length ? Math.max(...usos.map((u) => (s.disponivel.lte(0) ? 0 : Math.floor(s.disponivel.div(u.quantity).toNumber())))) : null;
    const media = await consumoMedio(tx, it.id);
    const prazo = it.preferredSupplier?.leadTimeDays ?? 3;
    const ponto = media.porDia.gt(0) ? pontoDeReposicao(media.porDia, prazo, it.safetyQty) : null;
    const alvo = it.targetQty ?? min.mul(2);
    const falta = alvo.sub(previsao);
    alertas.push({
      itemId: it.id, nome: it.name, unidade: it.unit as Unidade, fisico: s.fisico.toString(), reservado: s.reservado.toString(), disponivel: s.disponivel.toString(), minimo: min.toString(), zerado: s.disponivel.lte(0), lotesPossiveis: lotes,
      fornecedor: it.preferredSupplier?.name ?? null,
      pedidoAberto: cheg.map((c) => ({ numero: c.pedidoNumero, fornecedor: c.fornecedor, pendente: c.pendente.toString(), previsto: c.previsto ? isoDia(c.previsto) : null, atrasado: c.atrasado })),
      previsao: previsao.toString(), pontoReposicao: ponto?.toString() ?? null, dadosInsuficientes: media.dadosInsuficientes, sugestaoCompra: falta.gt(0) ? falta.toString() : null,
    });
  }
  // zerados primeiro; depois os mais abaixo do mínimo
  alertas.sort((a, b) => Number(b.zerado) - Number(a.zerado) || D(a.disponivel).div(D(a.minimo)).toNumber() - D(b.disponivel).div(D(b.minimo)).toNumber());
  return alertas;
}

// ---------------------------------------------------------------------------
// Sugestão de compra (o gestor revisa) e pedidos
// ---------------------------------------------------------------------------

const arredondarPraCima = (v: Prisma.Decimal, passo: Prisma.Decimal) => (passo.gt(0) ? v.div(passo).ceil().mul(passo) : v);

export type Sugestao = { itemId: string; nome: string; unidade: Unidade; quantidade: string; embalagem: string | null; pacotes: string | null; packagingId: string | null; custoUnitCents: number | null; atrasado: boolean };
export type SugestaoFornecedor = { supplierId: string | null; fornecedor: string; itens: Sugestao[]; texto: string };

/**
 * Compra sugerida = diferença positiva entre o estoque-alvo e o saldo projetado na chegada, arredondada pra embalagem de compra
 * e respeitando o pedido mínimo do fornecedor. Agrupada por fornecedor, com texto pronto pra copiar (WhatsApp/e-mail).
 */
export async function sugerirCompras(tx: Tx, verCustos = false): Promise<SugestaoFornecedor[]> {
  const alertas = await listarAlertas(tx);
  const itens = await tx.stockItem.findMany({ where: { id: { in: alertas.map((a) => a.itemId) } }, include: { packagings: true, supplierItems: { include: { packaging: true } }, preferredSupplier: true } });
  const grupos = new Map<string, SugestaoFornecedor>();
  for (const a of alertas) {
    if (!a.sugestaoCompra) continue;
    const it = itens.find((i) => i.id === a.itemId)!;
    const ligacao = it.supplierItems.find((s) => s.supplierId === it.preferredSupplierId) ?? it.supplierItems[0];
    const emb = ligacao?.packaging ?? it.packagings[0] ?? null;
    let qtd = D(a.sugestaoCompra);
    if (emb) qtd = arredondarPraCima(qtd, emb.quantity);
    if (ligacao?.minOrderQty && qtd.lt(ligacao.minOrderQty)) qtd = emb ? arredondarPraCima(ligacao.minOrderQty, emb.quantity) : ligacao.minOrderQty;
    const chave = ligacao?.supplierId ?? it.preferredSupplierId ?? "sem";
    const g = grupos.get(chave) ?? { supplierId: chave === "sem" ? null : chave, fornecedor: ligacao ? (await tx.stockSupplier.findUniqueOrThrow({ where: { id: ligacao.supplierId } })).name : it.preferredSupplier?.name ?? "Sem fornecedor definido", itens: [], texto: "" };
    g.itens.push({
      itemId: it.id, nome: it.name, unidade: it.unit as Unidade, quantidade: qtd.toString(), embalagem: emb?.name ?? null, pacotes: emb ? qtd.div(emb.quantity).toString() : null, packagingId: emb?.id ?? null,
      custoUnitCents: verCustos ? ligacao?.priceCents ?? it.costCents ?? null : null, atrasado: a.pedidoAberto.some((p) => p.atrasado),
    });
    grupos.set(chave, g);
  }
  const lista = [...grupos.values()];
  for (const g of lista) g.texto = textoDoPedido(g.fornecedor, g.itens.map((i) => ({ nome: i.nome, quantidade: D(i.quantidade), unidade: i.unidade, embalagem: i.embalagem, pacotes: i.pacotes ? D(i.pacotes) : null })));
  return lista;
}

export function textoDoPedido(fornecedor: string, itens: { nome: string; quantidade: Prisma.Decimal; unidade: Unidade; embalagem: string | null; pacotes: Prisma.Decimal | null }[], expectedAt?: Date | null) {
  const linhas = itens.map((i) => `• ${i.pacotes && i.embalagem ? `${fmtQtd(i.pacotes)} × ${i.embalagem} ` : ""}${i.nome} (${fmtQtd(i.quantidade, i.unidade)})`);
  return [`Olá, ${fornecedor}! Pedido da La Mia Dolce Vita:`, ...linhas, ...(expectedAt ? [`Entrega prevista: ${isoDia(expectedAt).split("-").reverse().join("/")}`] : []), "Pode confirmar o valor e o prazo? Obrigado!"].join("\n");
}

export type LinhaPedido = { itemId: string; quantity?: Prisma.Decimal | null; pacotes?: Prisma.Decimal | null; packagingId?: string | null; unitCostCents?: number | null };

async function resolverLinha(tx: Tx, l: LinhaPedido) {
  const emb = l.packagingId ? await tx.stockPackaging.findFirst({ where: { id: l.packagingId, itemId: l.itemId } }) : null;
  if (l.packagingId && !emb) throw erro("EMBALAGEM_INVALIDA", "Essa embalagem não é desse item.");
  const qtd = l.pacotes && emb ? l.pacotes.mul(emb.quantity) : l.quantity;
  if (!qtd || qtd.lte(0)) throw erro("QUANTIDADE_INVALIDA", "Informe a quantidade de cada item do pedido.");
  return { itemId: l.itemId, orderedQty: qtd, packagingId: emb?.id ?? null, unitCostCents: l.unitCostCents ?? null };
}

export async function criarPedido(tx: Tx, p: { userId: string; supplierId: string; expectedAt?: string | null; notes?: string | null; linhas: LinhaPedido[] }) {
  if (!p.linhas.length) throw erro("SEM_LINHAS", "Coloque pelo menos um item no pedido.");
  const forn = await tx.stockSupplier.findUnique({ where: { id: p.supplierId } });
  if (!forn) throw erro("FORNECEDOR_INVALIDO", "Fornecedor não encontrado.");
  const linhas = [];
  for (const l of p.linhas) linhas.push(await resolverLinha(tx, l));
  const prazo = forn.leadTimeDays;
  const o = await tx.stockPurchaseOrder.create({
    data: { supplierId: p.supplierId, expectedAt: p.expectedAt ? dataOperacional(p.expectedAt) : new Date(dataOperacional().getTime() + prazo * 86400000), notes: p.notes ?? null, createdById: p.userId, lines: { create: linhas } },
  });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_PEDIDO_CRIADO", targetType: "StockPurchaseOrder", targetId: o.id, metadata: { numero: o.number } });
  return o;
}

async function pedido(tx: Tx, id: string) {
  const o = await tx.stockPurchaseOrder.findUnique({ where: { id }, include: { lines: { include: { item: true, packaging: true } }, supplier: true } });
  if (!o) throw erro("NAO_ENCONTRADO", "Pedido não encontrado.");
  return o;
}

/** Rascunho → Pedido (enviado ao fornecedor). Daqui pra frente o saldo só sobe quando o recebimento é confirmado. */
export async function enviarPedido(tx: Tx, p: { userId: string; orderId: string }) {
  const o = await pedido(tx, p.orderId);
  if (o.status !== "RASCUNHO") throw erro("STATUS_INVALIDO", "Só dá pra enviar um pedido que está em rascunho.");
  await tx.stockPurchaseOrder.update({ where: { id: o.id }, data: { status: "PEDIDO", sentAt: new Date() } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_PEDIDO_ENVIADO", targetType: "StockPurchaseOrder", targetId: o.id });
  return textoDoPedido(o.supplier.name, o.lines.map((l) => ({ nome: l.item.name, quantidade: l.orderedQty, unidade: l.item.unit as Unidade, embalagem: l.packaging?.name ?? null, pacotes: l.packaging ? l.orderedQty.div(l.packaging.quantity) : null })), o.expectedAt);
}

export async function cancelarPedido(tx: Tx, p: { userId: string; orderId: string }) {
  const o = await pedido(tx, p.orderId);
  if (["RECEBIDO", "CANCELADO"].includes(o.status) || o.lines.some((l) => l.receivedQty.gt(0))) throw erro("STATUS_INVALIDO", "Esse pedido já tem recebimento: não dá pra cancelar. Estorne o recebimento antes ou deixe pendente.");
  await tx.stockPurchaseOrder.update({ where: { id: o.id }, data: { status: "CANCELADO" } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_PEDIDO_CANCELADO", targetType: "StockPurchaseOrder", targetId: o.id });
}

/**
 * Recebimento total ou PARCIAL. O saldo só sobe aqui (nunca quando o pedido é feito). Cada linha entra como movimento ligado ao pedido;
 * passar do pedido é permitido (o fornecedor mandou a mais) e fica registrado.
 */
export async function receberPedido(tx: Tx, p: { userId: string; orderId: string; chave?: string | null; locationId?: string | null; operationalDate?: string | null; linhas: { lineId: string; quantity?: Prisma.Decimal | null; pacotes?: Prisma.Decimal | null; costCents?: number | null; lotCode?: string | null; expiresAt?: Date | null }[] }) {
  const o = await pedido(tx, p.orderId);
  if (!["PEDIDO", "PARCIAL"].includes(o.status)) throw erro("STATUS_INVALIDO", o.status === "RASCUNHO" ? "Envie o pedido ao fornecedor antes de receber." : "Esse pedido não aceita mais recebimento.");
  const loc = await escolherLocal(tx, p.locationId);
  let recebidas = 0;
  for (const r of p.linhas) {
    const linha = o.lines.find((l) => l.id === r.lineId);
    if (!linha) throw erro("LINHA_INVALIDA", "Uma das linhas não pertence a esse pedido.");
    const qtd = r.pacotes && linha.packaging ? r.pacotes.mul(linha.packaging.quantity) : r.quantity;
    if (!qtd || qtd.lte(0)) continue;
    const r1 = await registrarEntrada(tx, {
      userId: p.userId, locationId: loc.id, origin: o.supplier.name, operationalDate: p.operationalDate, chave: p.chave ? `${p.chave}:${linha.id}` : null, reason: "COMPRA", purchaseLineId: linha.id,
      linhas: [{ itemId: linha.itemId, quantity: qtd, costCents: r.costCents ?? linha.unitCostCents, lotCode: r.lotCode, expiresAt: r.expiresAt, note: `Pedido #${o.number}` }],
    });
    if (!r1.repetido) recebidas += 1;
  }
  if (!recebidas) throw erro("NADA_RECEBIDO", "Informe a quantidade recebida de pelo menos um item.");
  // receivedQty = soma dos movimentos ligados (fonte única da verdade; o estorno também entra nessa conta)
  for (const l of o.lines) {
    const soma = (await tx.stockMovement.aggregate({ where: { purchaseLineId: l.id }, _sum: { quantity: true } }))._sum.quantity ?? ZERO;
    await tx.stockPurchaseLine.update({ where: { id: l.id }, data: { receivedQty: soma } });
  }
  await atualizarStatusCompra(tx, o.id);
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_PEDIDO_RECEBIDO", targetType: "StockPurchaseOrder", targetId: o.id });
  return (await pedido(tx, o.id)).status;
}

export async function listarPedidos(tx: Tx, status?: string[], verCustos = false) {
  const hoje = dataOperacional();
  const os = await tx.stockPurchaseOrder.findMany({ where: status ? { status: { in: status as never[] } } : {}, orderBy: { number: "desc" }, take: 100, include: { supplier: true, lines: { include: { item: true, packaging: true } } } });
  return os.map((o) => ({
    id: o.id, numero: o.number, status: o.status, fornecedor: o.supplier.name, previsto: o.expectedAt ? isoDia(o.expectedAt) : null, atrasado: !!o.expectedAt && o.expectedAt < hoje && ["PEDIDO", "PARCIAL"].includes(o.status), criadoEm: o.createdAt.toISOString(), notas: o.notes,
    totalCents: verCustos && o.lines.every((l) => l.unitCostCents !== null) ? Math.round(o.lines.reduce((a, l) => a + (l.unitCostCents ?? 0) * Number(l.orderedQty), 0)) : null,
    linhas: o.lines.map((l) => ({ id: l.id, itemId: l.itemId, nome: l.item.name, unidade: l.item.unit, pedido: l.orderedQty.toString(), recebido: l.receivedQty.toString(), pendente: l.orderedQty.sub(l.receivedQty).toString(), embalagem: l.packaging?.name ?? null, pacotes: l.packaging ? l.orderedQty.div(l.packaging.quantity).toString() : null, custoCents: verCustos ? l.unitCostCents : null })),
  }));
}

