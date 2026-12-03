import { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import {
  aplicarMovimentos, dataOperacional, erro, escolherLocal, estornarVarios, isoDia, saldosDosItens, saldoVazio, travarItens, type Tx,
} from "@/lib/estoque-core";
import { D, ZERO, fmtQtd, type Unidade } from "@/lib/estoque-unidades";

// ---------------------------------------------------------------------------
// Receitas (cada alteração vira uma VERSÃO nova: ordens antigas continuam apontando pra versão em que foram feitas)
// ---------------------------------------------------------------------------

export type LinhaReceita = { itemId: string; quantity: Prisma.Decimal };

async function conferirLinhasReceita(tx: Tx, produtoId: string, linhas: LinhaReceita[]) {
  if (!linhas.length) throw erro("RECEITA_SEM_INSUMOS", "A receita precisa de pelo menos um insumo.");
  const ids = linhas.map((l) => l.itemId);
  if (new Set(ids).size !== ids.length) throw erro("INSUMO_REPETIDO", "Um insumo aparece duas vezes na receita. Some as quantidades numa linha só.");
  if (ids.includes(produtoId)) throw erro("INSUMO_INVALIDO", "O produto final não pode ser insumo dele mesmo.");
  for (const l of linhas) if (l.quantity.lte(0)) throw erro("QUANTIDADE_INVALIDA", "A quantidade de cada insumo precisa ser maior que zero.");
  const achados = await tx.stockItem.count({ where: { id: { in: ids } } });
  if (achados !== ids.length) throw erro("ITEM_NAO_ENCONTRADO", "Um dos insumos não existe.");
}

export async function criarReceita(tx: Tx, p: { userId: string; produtoId: string; nome?: string | null; rendimento: Prisma.Decimal; linhas: LinhaReceita[] }) {
  const produto = await tx.stockItem.findUnique({ where: { id: p.produtoId } });
  if (!produto) throw erro("ITEM_NAO_ENCONTRADO", "Produto final não encontrado.");
  if (!produto.controlled) throw erro("ITEM_NAO_CONTROLADO", "O produto final precisa controlar saldo.");
  if (await tx.stockRecipe.findUnique({ where: { productItemId: p.produtoId } })) throw erro("RECEITA_JA_EXISTE", "Esse produto já tem receita: edite a que existe (vira uma versão nova).");
  if (p.rendimento.lte(0)) throw erro("RENDIMENTO_INVALIDO", "Informe quanto 1 receita rende.");
  await conferirLinhasReceita(tx, p.produtoId, p.linhas);
  const r = await tx.stockRecipe.create({
    data: {
      productItemId: p.produtoId, name: p.nome?.trim() || produto.name,
      versions: { create: { version: 1, yieldQty: p.rendimento, createdById: p.userId, lines: { create: p.linhas.map((l) => ({ itemId: l.itemId, quantity: l.quantity })) } } },
    },
  });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_RECEITA_CRIADA", targetType: "StockRecipe", targetId: r.id });
  return r;
}

export async function editarReceita(tx: Tx, p: { userId: string; recipeId: string; nome?: string | null; rendimento: Prisma.Decimal; linhas: LinhaReceita[]; ativa?: boolean }) {
  const r = await tx.stockRecipe.findUnique({ where: { id: p.recipeId } });
  if (!r) throw erro("NAO_ENCONTRADO", "Receita não encontrada.");
  if (p.rendimento.lte(0)) throw erro("RENDIMENTO_INVALIDO", "Informe quanto 1 receita rende.");
  await conferirLinhasReceita(tx, r.productItemId, p.linhas);
  const nova = r.currentVersion + 1;
  await tx.stockRecipeVersion.create({ data: { recipeId: r.id, version: nova, yieldQty: p.rendimento, createdById: p.userId, lines: { create: p.linhas.map((l) => ({ itemId: l.itemId, quantity: l.quantity })) } } });
  await tx.stockRecipe.update({ where: { id: r.id }, data: { currentVersion: nova, name: p.nome?.trim() || r.name, active: p.ativa ?? r.active } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_RECEITA_NOVA_VERSAO", targetType: "StockRecipe", targetId: r.id, metadata: { versao: nova } });
  return { versao: nova };
}

const VERSAO_COM_LINHAS = { include: { lines: { include: { item: true } }, recipe: { include: { productItem: true } } } } as const;

async function versaoAtual(tx: Tx, recipeId: string) {
  const r = await tx.stockRecipe.findUnique({ where: { id: recipeId } });
  if (!r) throw erro("NAO_ENCONTRADO", "Receita não encontrada.");
  if (!r.active) throw erro("RECEITA_INATIVA", "Essa receita está inativa.");
  return tx.stockRecipeVersion.findUniqueOrThrow({ where: { recipeId_version: { recipeId, version: r.currentVersion } }, ...VERSAO_COM_LINHAS });
}

export async function listarReceitas(tx: Tx, verCustos: boolean) {
  const rs = await tx.stockRecipe.findMany({ orderBy: { name: "asc" }, include: { productItem: true } });
  const out = [];
  for (const r of rs) {
    const v = await tx.stockRecipeVersion.findUniqueOrThrow({ where: { recipeId_version: { recipeId: r.id, version: r.currentVersion } }, include: { lines: { include: { item: true } } } });
    let custo: number | null = null;
    if (verCustos && v.lines.every((l) => l.item.costCents !== null)) custo = Math.round(v.lines.reduce((a, l) => a + (l.item.costCents ?? 0) * Number(l.quantity), 0));
    out.push({
      id: r.id, nome: r.name, ativa: r.active, versao: r.currentVersion, produtoId: r.productItemId, produto: r.productItem.name, unidade: r.productItem.unit, rendimento: v.yieldQty.toString(),
      custoPorReceitaCents: custo, custoPorUnidadeCents: custo !== null && v.yieldQty.gt(0) ? Math.round(custo / Number(v.yieldQty)) : null,
      linhas: v.lines.map((l) => ({ itemId: l.itemId, nome: l.item.name, unidade: l.item.unit, quantity: l.quantity.toString(), controlado: l.item.controlled })),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Planejamento (simulação de lotes)
// ---------------------------------------------------------------------------

export type LinhaPlano = { itemId: string; nome: string; unidade: Unidade; controlado: boolean; porReceita: string; necessario: string; utilizavel: string; reservadoPorOutros: string; disponivel: string; falta: string };

export async function simularProducao(tx: Tx, p: { recipeId: string; batches: number; locationId?: string | null; ignorarReservaDaOrdem?: string }) {
  if (!Number.isInteger(p.batches) || p.batches < 1) throw erro("LOTES_INVALIDOS", "Informe quantas receitas (lotes) quer fazer: um número inteiro, 1 ou mais.");
  const v = await versaoAtual(tx, p.recipeId);
  const loc = await escolherLocal(tx, p.locationId);
  const controlados = v.lines.filter((l) => l.item.controlled);
  const saldos = await saldosDosItens(tx, controlados.map((l) => l.itemId), loc.id);
  const donoDaReserva = p.ignorarReservaDaOrdem
    ? await tx.stockReservation.groupBy({ by: ["itemId"], where: { orderId: p.ignorarReservaDaOrdem, status: "ATIVA", locationId: loc.id }, _sum: { quantity: true } })
    : [];
  const proprias = new Map(donoDaReserva.map((r) => [r.itemId, r._sum.quantity ?? ZERO]));

  let possiveis: number | null = null;
  const linhas: LinhaPlano[] = v.lines.map((l) => {
    const necessario = l.quantity.mul(p.batches);
    if (!l.item.controlled) {
      return { itemId: l.itemId, nome: l.item.name, unidade: l.item.unit as Unidade, controlado: false, porReceita: l.quantity.toString(), necessario: necessario.toString(), utilizavel: "0", reservadoPorOutros: "0", disponivel: "0", falta: "0" };
    }
    const s = saldos.get(l.itemId) ?? saldoVazio();
    const deOutros = s.reservado.sub(proprias.get(l.itemId) ?? ZERO);
    const disp = s.utilizavel.sub(deOutros);
    const falta = necessario.sub(disp);
    const cabem = disp.lte(0) ? 0 : Math.floor(disp.div(l.quantity).toNumber());
    possiveis = possiveis === null ? cabem : Math.min(possiveis, cabem);
    return { itemId: l.itemId, nome: l.item.name, unidade: l.item.unit as Unidade, controlado: true, porReceita: l.quantity.toString(), necessario: necessario.toString(), utilizavel: s.utilizavel.toString(), reservadoPorOutros: deOutros.toString(), disponivel: disp.toString(), falta: falta.gt(0) ? falta.toString() : "0" };
  });
  const faltas = linhas.filter((l) => D(l.falta).gt(0));
  return {
    receita: { id: v.recipeId, nome: v.recipe.name, versao: v.version, versionId: v.id, produto: v.recipe.productItem.name, unidade: v.recipe.productItem.unit, produtoId: v.recipe.productItemId },
    locationId: loc.id, lotes: p.batches, rendimentoPrevisto: v.yieldQty.mul(p.batches).toString(), linhas, completo: faltas.length === 0,
    lotesPossiveis: possiveis ?? p.batches, faltas: faltas.map((f) => ({ itemId: f.itemId, nome: f.nome, falta: f.falta, unidade: f.unidade })),
  };
}

// ---------------------------------------------------------------------------
// Ordem de produção
// ---------------------------------------------------------------------------

export async function criarOrdem(tx: Tx, p: { userId: string; recipeId: string; batches: number; locationId?: string | null; plannedFor?: string | null; chave?: string | null; note?: string | null }) {
  if (p.chave) {
    const ja = await tx.stockProductionOrder.findUnique({ where: { idempotencyKey: p.chave } });
    if (ja) return ja;
  }
  const v = await versaoAtual(tx, p.recipeId);
  const loc = await escolherLocal(tx, p.locationId);
  if (!Number.isInteger(p.batches) || p.batches < 1) throw erro("LOTES_INVALIDOS", "Informe quantas receitas (lotes) quer fazer.");
  const o = await tx.stockProductionOrder.create({
    data: {
      versionId: v.id, locationId: loc.id, batches: p.batches, plannedYield: v.yieldQty.mul(p.batches), plannedFor: dataOperacional(p.plannedFor), createdById: p.userId, idempotencyKey: p.chave ?? null, note: p.note ?? null,
      lines: { create: v.lines.map((l) => ({ itemId: l.itemId, plannedQty: l.quantity.mul(p.batches) })) },
    },
  });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_PRODUCAO_CRIADA", targetType: "StockProductionOrder", targetId: o.id, metadata: { numero: o.number, lotes: p.batches } });
  return o;
}

async function ordemTravada(tx: Tx, orderId: string) {
  await tx.$queryRaw`SELECT id FROM stock_production_orders WHERE id = ${orderId} FOR UPDATE`;
  const o = await tx.stockProductionOrder.findUnique({ where: { id: orderId }, include: { lines: { include: { item: true } }, version: { include: { recipe: { include: { productItem: true } } } } } });
  if (!o) throw erro("NAO_ENCONTRADO", "Ordem de produção não encontrada.");
  return o;
}

/** Aprova: reserva os insumos (some do "disponível", não do físico). Se faltar, a ordem fica PENDENTE listando o que falta e NADA é reservado. */
export async function aprovarOrdem(tx: Tx, p: { orderId: string; userId: string }) {
  const o = await ordemTravada(tx, p.orderId);
  if (!["PLANEJADA", "PENDENTE_FALTA"].includes(o.status)) throw erro("STATUS_INVALIDO", `A ordem #${o.number} já está ${o.status === "APROVADA" ? "aprovada" : "encerrada"}.`);
  await travarItens(tx, o.lines.map((l) => l.itemId));
  const controlados = o.lines.filter((l) => l.item.controlled);
  const saldos = await saldosDosItens(tx, controlados.map((l) => l.itemId), o.locationId);
  const faltas: { itemId: string; nome: string; falta: string; unidade: Unidade }[] = [];
  for (const l of controlados) {
    const s = saldos.get(l.itemId) ?? saldoVazio();
    const falta = l.plannedQty.sub(s.disponivel);
    if (falta.gt(0)) faltas.push({ itemId: l.itemId, nome: l.item.name, falta: falta.toString(), unidade: l.item.unit as Unidade });
  }
  if (faltas.length) {
    await tx.stockProductionOrder.update({ where: { id: o.id }, data: { status: "PENDENTE_FALTA", shortage: faltas } });
    return { status: "PENDENTE_FALTA" as const, faltas };
  }
  for (const l of controlados) await tx.stockReservation.create({ data: { itemId: l.itemId, locationId: o.locationId, quantity: l.plannedQty, orderId: o.id, neededOn: o.plannedFor } });
  await tx.stockProductionOrder.update({ where: { id: o.id }, data: { status: "APROVADA", shortage: Prisma.DbNull } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_PRODUCAO_APROVADA", targetType: "StockProductionOrder", targetId: o.id });
  return { status: "APROVADA" as const, faltas: [] };
}

export async function cancelarOrdem(tx: Tx, p: { orderId: string; userId: string }) {
  const o = await ordemTravada(tx, p.orderId);
  if (!["PLANEJADA", "APROVADA", "PENDENTE_FALTA"].includes(o.status)) throw erro("STATUS_INVALIDO", "Essa ordem não pode mais ser cancelada (já foi concluída ou cancelada).");
  await tx.stockReservation.updateMany({ where: { orderId: o.id, status: "ATIVA" }, data: { status: "CANCELADA" } }); // libera os insumos
  await tx.stockProductionOrder.update({ where: { id: o.id }, data: { status: "CANCELADA" } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_PRODUCAO_CANCELADA", targetType: "StockProductionOrder", targetId: o.id });
}

/**
 * Conclui a produção: consome os insumos (reais), dá entrada no produto final (rendimento real), libera a reserva e registra tudo
 * numa transação só. Confere o saldo de novo no servidor; uma segunda confirmação da mesma ordem é recusada.
 */
export async function concluirOrdem(
  tx: Tx,
  p: { orderId: string; userId: string; rendimentoReal: Prisma.Decimal; consumos?: { itemId: string; quantity: Prisma.Decimal; lotId?: string | null }[]; motivoDiferenca?: string | null; validade?: Date | null; loteCodigo?: string | null }
) {
  const o = await ordemTravada(tx, p.orderId);
  if (o.status === "CONCLUIDA") throw erro("JA_CONCLUIDA", `A ordem #${o.number} já foi concluída. Não dá pra confirmar duas vezes (o estoque já foi baixado).`);
  if (["CANCELADA", "ESTORNADA"].includes(o.status)) throw erro("STATUS_INVALIDO", `A ordem #${o.number} está ${o.status === "CANCELADA" ? "cancelada" : "estornada"}.`);
  if (p.rendimentoReal.lt(0)) throw erro("RENDIMENTO_INVALIDO", "O rendimento real não pode ser negativo.");
  const produto = o.version.recipe.productItem;
  await travarItens(tx, [...o.lines.map((l) => l.itemId), produto.id]);

  const reais = new Map(o.lines.map((l) => [l.itemId, l.plannedQty]));
  const lotesEscolhidos = new Map<string, string | null>();
  for (const c of p.consumos ?? []) {
    if (!reais.has(c.itemId)) throw erro("INSUMO_INVALIDO", "Esse insumo não faz parte da receita.");
    if (c.quantity.lt(0)) throw erro("QUANTIDADE_INVALIDA", "Quantidade consumida inválida.");
    reais.set(c.itemId, c.quantity);
    if (c.lotId) lotesEscolhidos.set(c.itemId, c.lotId);
  }
  const mudou = !p.rendimentoReal.equals(o.plannedYield) || o.lines.some((l) => !reais.get(l.itemId)!.equals(l.plannedQty));
  if (mudou && !(p.motivoDiferenca && p.motivoDiferenca.trim().length >= 3)) throw erro("MOTIVO_DIFERENCA", "O que foi usado ou produzido ficou diferente do planejado: explique o motivo da diferença.");
  if (produto.trackLots && !p.validade) throw erro("LOTE_OBRIGATORIO", `${produto.name} controla validade: informe a validade do lote produzido.`);

  // Saldo conferido de novo, agora: físico utilizável menos a reserva de OUTRAS ordens.
  const controlados = o.lines.filter((l) => l.item.controlled);
  const saldos = await saldosDosItens(tx, controlados.map((l) => l.itemId), o.locationId);
  const proprias = new Map((await tx.stockReservation.findMany({ where: { orderId: o.id, status: "ATIVA" } })).map((r) => [r.itemId, r.quantity]));
  const faltas: string[] = [];
  for (const l of controlados) {
    const s = saldos.get(l.itemId) ?? saldoVazio();
    const disp = s.utilizavel.sub(s.reservado.sub(proprias.get(l.itemId) ?? ZERO));
    const usa = reais.get(l.itemId)!;
    if (disp.lt(usa)) faltas.push(`${l.item.name}: falta ${fmtQtd(usa.sub(disp), l.item.unit as Unidade)}`);
  }
  if (faltas.length) {
    throw erro("SALDO_INSUFICIENTE", `Não dá para produzir: ${faltas.join("; ")}. O estoque não foi mexido.`);
  }

  const grupo = `prod-${o.id}`;
  const dia = dataOperacional();
  const linhas = [];
  for (const l of controlados) {
    const usa = reais.get(l.itemId)!;
    if (usa.gt(0)) linhas.push({ itemId: l.itemId, locationId: o.locationId, quantity: usa.neg(), kind: "PRODUCAO_CONSUMO" as const, reason: "PRODUCAO", operationalDate: dia, userId: p.userId, groupId: grupo, refType: "PRODUCAO", refId: o.id, lotId: lotesEscolhidos.get(l.itemId) ?? null });
  }
  const consumo = linhas.length ? await aplicarMovimentos(tx, linhas) : { criados: [] };

  let loteProduzido: string | null = null;
  if (p.rendimentoReal.gt(0)) {
    const codigo = p.loteCodigo?.trim() || `P${o.number}`;
    const entrada = await aplicarMovimentos(tx, [{
      itemId: produto.id, locationId: o.locationId, quantity: p.rendimentoReal, kind: "PRODUCAO_ENTRADA", reason: "PRODUCAO", operationalDate: dia, userId: p.userId, groupId: grupo, refType: "PRODUCAO", refId: o.id,
      lotCode: codigo, expiresAt: p.validade ?? null, note: `Produção #${o.number} (receita v${o.version.version})`,
    }]);
    loteProduzido = entrada.criados[0].lotId;
    if (loteProduzido) await tx.stockLot.update({ where: { id: loteProduzido }, data: { producedByOrderId: o.id } });
  }

  for (const l of o.lines) await tx.stockProductionLine.update({ where: { id: l.id }, data: { actualQty: reais.get(l.itemId)! } });
  await tx.stockReservation.updateMany({ where: { orderId: o.id, status: "ATIVA" }, data: { status: "CONSUMIDA" } });
  await tx.stockProductionOrder.update({
    where: { id: o.id },
    data: { status: "CONCLUIDA", actualYield: p.rendimentoReal, varianceReason: mudou ? p.motivoDiferenca!.trim() : null, producedLotId: loteProduzido, concludedAt: new Date(), concludedById: p.userId, shortage: Prisma.DbNull },
  });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_PRODUCAO_CONCLUIDA", targetType: "StockProductionOrder", targetId: o.id, metadata: { numero: o.number, rendimento: p.rendimentoReal.toString(), versaoReceita: o.version.version } });
  return { numero: o.number, consumidos: consumo.criados.length, loteProduzido };
}

/** Estorno autorizado: desfaz os insumos e o produto final da produção (se o produto já foi vendido/usado, recusa e manda revisar por contagem). */
export async function estornarProducao(tx: Tx, p: { orderId: string; userId: string; motivo: string }) {
  if (p.motivo.trim().length < 3) throw erro("MOTIVO_OBRIGATORIO", "Explique o motivo do estorno.");
  const o = await ordemTravada(tx, p.orderId);
  if (o.status !== "CONCLUIDA") throw erro("STATUS_INVALIDO", "Só dá pra estornar uma produção concluída.");
  const movs = await tx.stockMovement.findMany({ where: { refType: "PRODUCAO", refId: o.id, kind: { in: ["PRODUCAO_CONSUMO", "PRODUCAO_ENTRADA"] } }, select: { id: true } });
  await estornarVarios(tx, movs.map((m) => m.id), p.userId, p.motivo.trim());
  await tx.stockProductionOrder.update({ where: { id: o.id }, data: { status: "ESTORNADA", note: `${o.note ? o.note + " | " : ""}Estornada: ${p.motivo.trim()}` } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_PRODUCAO_ESTORNADA", targetType: "StockProductionOrder", targetId: o.id, metadata: { motivo: p.motivo } });
}

export async function listarOrdens(tx: Tx, f: { status?: string[]; de?: Date; ate?: Date; limite?: number } = {}, verCustos = false) {
  const os = await tx.stockProductionOrder.findMany({
    where: { ...(f.status ? { status: { in: f.status as never[] } } : {}), ...(f.de || f.ate ? { plannedFor: { ...(f.de ? { gte: f.de } : {}), ...(f.ate ? { lte: f.ate } : {}) } } : {}) },
    orderBy: [{ plannedFor: "desc" }, { number: "desc" }], take: f.limite ?? 100,
    include: { lines: { include: { item: true } }, version: { include: { recipe: { include: { productItem: true } } } }, location: true },
  });
  return os.map((o) => {
    const custo = verCustos && o.status === "CONCLUIDA" && o.lines.every((l) => l.item.costCents !== null) ? Math.round(o.lines.reduce((a, l) => a + (l.item.costCents ?? 0) * Number(l.actualQty ?? l.plannedQty), 0)) : null;
    return {
      id: o.id, numero: o.number, status: o.status, receita: o.version.recipe.name, versaoReceita: o.version.version, produto: o.version.recipe.productItem.name, unidade: o.version.recipe.productItem.unit,
      lotes: o.batches, previsto: o.plannedYield.toString(), real: o.actualYield?.toString() ?? null, perda: o.actualYield ? o.plannedYield.sub(o.actualYield).toString() : null,
      motivoDiferenca: o.varianceReason, dia: isoDia(o.plannedFor), local: o.location.name, faltas: o.shortage, custoEstimadoCents: custo, concluidaEm: o.concludedAt?.toISOString() ?? null,
      linhas: o.lines.map((l) => ({ itemId: l.itemId, nome: l.item.name, unidade: l.item.unit, previsto: l.plannedQty.toString(), real: l.actualQty?.toString() ?? null })),
    };
  });
}

/** Rastreio: de que lotes saiu o que foi consumido e qual lote nasceu. */
export async function rastreioDaOrdem(tx: Tx, orderId: string) {
  const movs = await tx.stockMovement.findMany({ where: { refType: "PRODUCAO", refId: orderId }, include: { item: true, lot: true }, orderBy: { createdAt: "asc" } });
  return movs.map((m) => ({ item: m.item.name, unidade: m.item.unit, tipo: m.kind, quantity: m.quantity.toString(), lote: m.lot?.code ?? null, validade: m.lot?.expiresAt ? isoDia(m.lot.expiresAt) : null, estornado: m.kind === "ESTORNO" }));
}
