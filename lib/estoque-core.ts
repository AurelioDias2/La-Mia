import { Prisma, PrismaClient, StockMovementKind } from "@prisma/client";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { dataDoExpediente } from "@/lib/delivery-date";
import { D, ZERO, fmtQtd, normalizarBusca, type Unidade } from "@/lib/estoque-unidades";

export type Tx = PrismaClient | Prisma.TransactionClient;
export const erro = (codigo: string, msg: string) => new RegraDeliveryError(codigo, msg);

/** Dia da operação (data local da loja). Texto "2026-12-05" ou vazio = hoje. */
export function dataOperacional(t?: string | null): Date {
  if (t && /^\d{4}-\d{2}-\d{2}$/.test(t)) return new Date(`${t}T00:00:00.000Z`);
  return dataDoExpediente();
}
export const isoDia = (d: Date) => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Locais e códigos
// ---------------------------------------------------------------------------

/** O estoque nasce com um local ("Estoque principal"); mais locais podem ser criados em Ajustes. */
export async function localPadrao(tx: Tx) {
  const achado = await tx.stockLocation.findFirst({ where: { isDefault: true, active: true } });
  if (achado) return achado;
  const qualquer = await tx.stockLocation.findFirst({ where: { active: true }, orderBy: { createdAt: "asc" } });
  if (qualquer) return qualquer;
  return tx.stockLocation.upsert({ where: { name: "Estoque principal" }, update: { isDefault: true, active: true }, create: { name: "Estoque principal", isDefault: true } });
}

export async function escolherLocal(tx: Tx, locationId?: string | null) {
  if (!locationId) return localPadrao(tx);
  const l = await tx.stockLocation.findUnique({ where: { id: locationId } });
  if (!l || !l.active) throw erro("LOCAL_INVALIDO", "Esse local não existe ou está inativo.");
  return l;
}

export async function proximoCodigoInterno(tx: Tx): Promise<string> {
  const ultimo = await tx.stockItem.findFirst({ where: { internalCode: { startsWith: "LM-" } }, orderBy: { internalCode: "desc" }, select: { internalCode: true } });
  let n = ultimo ? Number.parseInt(ultimo.internalCode.slice(3), 10) || 0 : 0;
  for (let i = 0; i < 50; i++) {
    n += 1;
    const codigo = `LM-${String(n).padStart(6, "0")}`;
    if (!(await tx.stockItemCode.findUnique({ where: { code: codigo } }))) return codigo;
  }
  throw erro("CODIGO_INDISPONIVEL", "Não foi possível gerar um código interno livre.");
}

/** Variações comuns do mesmo código (zero à esquerda do UPC/EAN): o leitor pode ler 12, 13 ou 14 dígitos. */
export function variacoesDeCodigo(codigo: string): string[] {
  const c = codigo.trim();
  const set = new Set<string>([c]);
  if (/^\d+$/.test(c)) {
    set.add(c.replace(/^0+/, "") || "0");
    for (const n of [12, 13, 14]) if (c.length < n) set.add(c.padStart(n, "0"));
  }
  return [...set];
}

export async function atualizarBusca(tx: Tx, itemId: string) {
  const it = await tx.stockItem.findUniqueOrThrow({ where: { id: itemId }, include: { codes: true } });
  const texto = normalizarBusca([it.name, ...it.aliases, it.internalCode, it.category ?? "", ...it.codes.map((c) => c.code)].join(" "));
  await tx.stockItem.update({ where: { id: itemId }, data: { searchText: texto } });
}

// ---------------------------------------------------------------------------
// Trava e saldos
// ---------------------------------------------------------------------------

/** Trava as linhas dos itens (ordem fixa, sem deadlock): duas pessoas mexendo no mesmo item esperam uma pela outra. */
export async function travarItens(tx: Tx, itemIds: string[]) {
  const ids = [...new Set(itemIds)].sort();
  if (!ids.length) return;
  await tx.$queryRaw`SELECT id FROM stock_items WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
}

export type SaldoLocal = { locationId: string; fisico: Prisma.Decimal; utilizavel: Prisma.Decimal };
export type Saldo = { fisico: Prisma.Decimal; utilizavel: Prisma.Decimal; reservado: Prisma.Decimal; disponivel: Prisma.Decimal; indisponivel: Prisma.Decimal; porLocal: SaldoLocal[] };
export const saldoVazio = (): Saldo => ({ fisico: ZERO, utilizavel: ZERO, reservado: ZERO, disponivel: ZERO, indisponivel: ZERO, porLocal: [] });

type LoteInfo = { status: string; expiresAt: Date | null; effectiveExpiresAt?: Date | null };
/** Validade que vale: a efetiva (depois de aberto) quando existe, senão a do fabricante. O menor prazo sempre vence. */
export const validadeEfetiva = (l: { expiresAt: Date | null; effectiveExpiresAt?: Date | null } | undefined | null): Date | null => {
  if (!l) return null;
  if (l.effectiveExpiresAt && l.expiresAt) return l.effectiveExpiresAt < l.expiresAt ? l.effectiveExpiresAt : l.expiresAt;
  return l.effectiveExpiresAt ?? l.expiresAt ?? null;
};
/** Lote que ainda pode ser usado: em uso (não em quarentena/descartado) e dentro da validade efetiva. */
export const loteUtil = (l: LoteInfo | undefined, hoje: Date) => {
  if (!l) return true;
  const v = validadeEfetiva(l);
  return l.status === "UTIL" && (!v || v >= hoje);
};

/**
 * Saldos por item. físico = soma de tudo; utilizável = físico menos lotes vencidos/em quarentena/descartados;
 * disponível = utilizável − reservas ativas (produções aprovadas). Calculado dos movimentos: nunca fica um número solto que possa errar.
 */
export async function saldosDosItens(tx: Tx, itemIds?: string[], locationId?: string, ate?: Date): Promise<Map<string, Saldo>> {
  const hoje = ate ?? dataOperacional();
  const where: Prisma.StockMovementWhereInput = {};
  if (ate) where.operationalDate = { lte: ate }; // posição numa data passada
  if (itemIds) where.itemId = { in: itemIds };
  if (locationId) where.locationId = locationId;
  const grupos = await tx.stockMovement.groupBy({ by: ["itemId", "locationId", "lotId"], where, _sum: { quantity: true } });
  const lotIds = [...new Set(grupos.map((g) => g.lotId).filter((x): x is string => !!x))];
  const lotes = new Map((lotIds.length ? await tx.stockLot.findMany({ where: { id: { in: lotIds } }, select: { id: true, status: true, expiresAt: true, effectiveExpiresAt: true } }) : []).map((l) => [l.id, l]));

  const mapa = new Map<string, Saldo>();
  const pegar = (id: string) => { let s = mapa.get(id); if (!s) { s = saldoVazio(); mapa.set(id, s); } return s; };
  for (const g of grupos) {
    const q = g._sum.quantity ?? ZERO;
    const s = pegar(g.itemId);
    const ok = loteUtil(g.lotId ? lotes.get(g.lotId) : undefined, hoje);
    s.fisico = s.fisico.add(q);
    if (ok) s.utilizavel = s.utilizavel.add(q); else s.indisponivel = s.indisponivel.add(q);
    let l = s.porLocal.find((x) => x.locationId === g.locationId);
    if (!l) { l = { locationId: g.locationId, fisico: ZERO, utilizavel: ZERO }; s.porLocal.push(l); }
    l.fisico = l.fisico.add(q);
    if (ok) l.utilizavel = l.utilizavel.add(q);
  }
  const rw: Prisma.StockReservationWhereInput = { status: "ATIVA" };
  if (itemIds) rw.itemId = { in: itemIds };
  if (locationId) rw.locationId = locationId;
  if (!ate) for (const r of await tx.stockReservation.groupBy({ by: ["itemId"], where: rw, _sum: { quantity: true } })) pegar(r.itemId).reservado = r._sum.quantity ?? ZERO;
  for (const s of mapa.values()) s.disponivel = s.utilizavel.sub(s.reservado);
  if (itemIds) for (const id of itemIds) pegar(id);
  return mapa;
}

export async function saldoDoItem(tx: Tx, itemId: string, locationId?: string) {
  return (await saldosDosItens(tx, [itemId], locationId)).get(itemId) ?? saldoVazio();
}

// ---------------------------------------------------------------------------
// Lotes (FEFO) e movimentos
// ---------------------------------------------------------------------------

export type Alocacao = { lotId: string | null; quantity: Prisma.Decimal };

/**
 * Distribui uma saída entre os lotes: o que vence primeiro sai primeiro (FEFO); o que não tem lote sai por último.
 * Vencimento/descarte usa os lotes vencidos/em quarentena; as demais saídas só usam lote utilizável.
 */
export async function alocarSaida(tx: Tx, itemId: string, locationId: string, qtd: Prisma.Decimal, opts: { somenteIndisponiveis?: boolean } = {}): Promise<Alocacao[]> {
  const hoje = dataOperacional();
  const porLote = await tx.stockMovement.groupBy({ by: ["lotId"], where: { itemId, locationId }, _sum: { quantity: true } });
  const lotIds = porLote.map((g) => g.lotId).filter((x): x is string => !!x);
  const lotes = new Map((lotIds.length ? await tx.stockLot.findMany({ where: { id: { in: lotIds } } }) : []).map((l) => [l.id, l]));
  const candidatos = porLote
    .filter((g) => g.lotId)
    .map((g) => ({ lotId: g.lotId as string, saldo: g._sum.quantity ?? ZERO, lote: lotes.get(g.lotId as string)! }))
    .filter((c) => c.saldo.gt(0) && (opts.somenteIndisponiveis ? !loteUtil(c.lote, hoje) : loteUtil(c.lote, hoje)))
    .sort((a, b) => (validadeEfetiva(a.lote)?.getTime() ?? Infinity) - (validadeEfetiva(b.lote)?.getTime() ?? Infinity) || a.lote.createdAt.getTime() - b.lote.createdAt.getTime());
  const semLote = opts.somenteIndisponiveis ? ZERO : (porLote.find((g) => !g.lotId)?._sum.quantity ?? ZERO);

  const saida: Alocacao[] = [];
  let falta = qtd;
  for (const c of candidatos) {
    if (falta.lte(0)) break;
    const tira = c.saldo.lt(falta) ? c.saldo : falta;
    saida.push({ lotId: c.lotId, quantity: tira });
    falta = falta.sub(tira);
  }
  if (falta.gt(0) && semLote.gt(0)) {
    const tira = semLote.lt(falta) ? semLote : falta;
    saida.push({ lotId: null, quantity: tira });
    falta = falta.sub(tira);
  }
  if (falta.gt(0)) saida.push({ lotId: null, quantity: falta }); // sobra: a checagem de saldo negativo recusa
  return saida;
}

export type LinhaMovimento = {
  itemId: string;
  locationId: string;
  quantity: Prisma.Decimal; // com sinal
  kind: StockMovementKind;
  reason?: string | null;
  origin?: string | null;
  destination?: string | null;
  note?: string | null;
  costCents?: number | null;
  operationalDate: Date;
  userId: string | null;
  idempotencyKey?: string | null;
  groupId?: string | null;
  refType?: string | null;
  refId?: string | null;
  purchaseLineId?: string | null;
  lotId?: string | null;
  lotCode?: string | null;
  expiresAt?: Date | null;
  loteStatus?: "UTIL" | "QUARENTENA";
  lotExtra?: DadosLote;
  /** Só o estorno e o ajuste de inventário passam disso: a conta já foi conferida por quem chama. */
  permitirNegativo?: boolean;
};

export const SAIDAS_COMUNS = ["USO_LOJA", "USO_AVULSO", "VENDA_MANUAL", "EVENTO", "CORTESIA", "DOACAO", "DEGUSTACAO", "CONSUMO_INTERNO", "PERDA", "AVARIA", "VENCIMENTO", "DEVOLUCAO_FORNECEDOR"] as const;
/** Motivos em que dizer PARA ONDE foi é obrigatório. */
export const SAIDAS_COM_DESTINO_OBRIGATORIO = ["USO_LOJA"] as const;
export const ROTULO_MOTIVO: Record<string, string> = {
  USO_LOJA: "Uso na loja", EVENTO: "Evento / encomenda", CORTESIA: "Cortesia / brinde", DOACAO: "Doação", USO_AVULSO: "Uso avulso", DEGUSTACAO: "Degustação", CONSUMO_INTERNO: "Consumo interno", ABERTURA_EMBALAGEM: "Embalagem aberta", CORRECAO: "Correção", VENDA_MANUAL: "Venda manual", PERDA: "Perda", AVARIA: "Avaria", VENCIMENTO: "Vencimento", DEVOLUCAO_FORNECEDOR: "Devolução ao fornecedor",
  DEVOLUCAO_CLIENTE: "Devolução de cliente", USO_DIARIO: "Baixa diária", COMPRA: "Compra", INVENTARIO: "Inventário", PRODUCAO: "Produção", TRANSFERENCIA: "Transferência", TRANSFERENCIA_ENVIO: "Transferência enviada", TRANSFERENCIA_DIVERGENCIA: "Transferência: voltou à origem", IMPORTACAO: "Saldo inicial (importação)", ESTORNO: "Estorno", SALDO_INICIAL: "Saldo inicial",
};

export type DadosLote = { manufacturedAt?: Date | null; supplierName?: string | null; invoiceId?: string | null; unitCostCents?: number | null; receivedAt?: Date | null };
async function garantirLote(tx: Tx, itemId: string, codigo: string, validade: Date | null | undefined, status: "UTIL" | "QUARENTENA", extra: DadosLote = {}) {
  const existente = await tx.stockLot.findUnique({ where: { itemId_code: { itemId, code: codigo } } });
  if (existente) {
    if (validade && existente.expiresAt && existente.expiresAt.getTime() !== validade.getTime()) {
      throw erro("LOTE_VALIDADE_DIFERENTE", `O lote ${codigo} já existe com outra validade (${isoDia(existente.expiresAt)}). Confira o lote da embalagem.`);
    }
    return existente;
  }
  return tx.stockLot.create({ data: { itemId, code: codigo, expiresAt: validade ?? null, status, manufacturedAt: extra.manufacturedAt ?? null, supplierName: extra.supplierName ?? null, invoiceId: extra.invoiceId ?? null, unitCostCents: extra.unitCostCents ?? null, receivedAt: extra.receivedAt ?? dataOperacional() } });
}

/** Último custo pago e custo médio ponderado (saldo físico antes × custo médio antigo + entrada × custo novo). Os custos históricos dos movimentos não mudam. */
async function atualizarCustos(tx: Tx, itemId: string, qtd: Prisma.Decimal, costCents: number) {
  const it = await tx.stockItem.findUnique({ where: { id: itemId }, select: { avgCostCents: true } });
  const antes = (await tx.stockMovement.aggregate({ where: { itemId }, _sum: { quantity: true } }))._sum.quantity ?? ZERO;
  const media = it?.avgCostCents != null && antes.gt(0) ? antes.mul(it.avgCostCents).add(qtd.mul(costCents)).div(antes.add(qtd)).round().toNumber() : costCents;
  await tx.stockItem.update({ where: { id: itemId }, data: { lastCostCents: costCents, avgCostCents: media } });
}

/**
 * Grava movimentos de uma operação, tudo ou nada. Confere saldo (não deixa negativo), reparte por lote (FEFO),
 * exige lote/validade quando o item controla e ignora envio repetido (mesma chave de idempotência).
 */
export async function aplicarMovimentos(tx: Tx, entrada: LinhaMovimento[]) {
  if (!entrada.length) throw erro("SEM_LINHAS", "Informe pelo menos um item.");
  const chaves = entrada.map((l) => l.idempotencyKey).filter((k): k is string => !!k);
  const repetidas = chaves.length ? new Set((await tx.stockMovement.findMany({ where: { idempotencyKey: { in: chaves } }, select: { idempotencyKey: true } })).map((m) => m.idempotencyKey as string)) : new Set<string>();
  const linhas = entrada.filter((l) => !l.idempotencyKey || !repetidas.has(l.idempotencyKey));
  if (!linhas.length) return { criados: [] as Awaited<ReturnType<typeof tx.stockMovement.create>>[], repetido: true };

  await travarItens(tx, linhas.map((l) => l.itemId));
  const itens = new Map((await tx.stockItem.findMany({ where: { id: { in: linhas.map((l) => l.itemId) } } })).map((i) => [i.id, i]));

  // Linha a linha, gravando na hora: a 2ª linha do mesmo item já enxerga o que a 1ª consumiu (lotes e saldo certos).
  const criados = [];
  for (const l of linhas) {
    const it = itens.get(l.itemId);
    if (!it) throw erro("ITEM_NAO_ENCONTRADO", "Item não encontrado.");
    if (l.quantity.isZero()) throw erro("QUANTIDADE_ZERO", `Informe a quantidade de ${it.name}.`);
    const entra = l.quantity.gt(0);
    if (!it.active && entra && l.kind !== "AJUSTE_INVENTARIO") throw erro("ITEM_INATIVO", `${it.name} está inativo.`);
    if (!it.controlled) throw erro("ITEM_NAO_CONTROLADO", `${it.name} não controla saldo (ex.: água): não tem movimento.`);

    const finais: LinhaMovimento[] = [];
    if (entra) {
      const exigeLote = it.trackLots && ["ENTRADA", "PRODUCAO_ENTRADA"].includes(l.kind) && !l.lotId;
      if (exigeLote && (!l.lotCode || !l.expiresAt)) throw erro("LOTE_OBRIGATORIO", `${it.name}: informe o lote e a validade (este item controla lote).`);
      let lotId = l.lotId ?? null;
      if (!lotId && l.lotCode) lotId = (await garantirLote(tx, l.itemId, l.lotCode.trim(), l.expiresAt, l.loteStatus ?? "UTIL", { unitCostCents: l.costCents ?? null, ...(l.lotExtra ?? {}) })).id;
      finais.push({ ...l, lotId });
    } else if (l.lotId || l.permitirNegativo) {
      finais.push(l);
    } else {
      const partes = await alocarSaida(tx, l.itemId, l.locationId, l.quantity.abs(), { somenteIndisponiveis: l.reason === "VENCIMENTO" });
      for (const p of partes) {
        finais.push({ ...l, lotId: p.lotId, quantity: p.quantity.neg(), idempotencyKey: partes.length > 1 && l.idempotencyKey ? `${l.idempotencyKey}#${p.lotId ?? "sem-lote"}` : l.idempotencyKey });
      }
    }

    for (const f of finais) {
      if (f.quantity.lt(0) && !f.permitirNegativo) {
        const atual = (await tx.stockMovement.aggregate({ where: { itemId: f.itemId, locationId: f.locationId, lotId: f.lotId ?? null }, _sum: { quantity: true } }))._sum.quantity ?? ZERO;
        if (atual.add(f.quantity).lt(0)) {
          const disp = f.lotId ? atual : (await saldoDoItem(tx, f.itemId, f.locationId)).utilizavel;
          throw erro("SALDO_INSUFICIENTE", `Saldo insuficiente de ${it.name}: tem ${fmtQtd(disp, it.unit as Unidade)} e a saída pede ${fmtQtd(l.quantity.abs(), it.unit as Unidade)}. Se o saldo do sistema está errado, faça uma contagem (Inventário).`);
        }
      }
      if (f.kind === "ENTRADA" && f.quantity.gt(0) && f.costCents != null && f.costCents > 0) await atualizarCustos(tx, f.itemId, f.quantity, f.costCents);
      criados.push(
        await tx.stockMovement.create({
          data: {
            itemId: f.itemId, locationId: f.locationId, lotId: f.lotId ?? null, kind: f.kind, quantity: f.quantity,
            reason: f.reason ?? null, origin: f.origin ?? null, destination: f.destination ?? null, note: f.note ?? null, costCents: f.costCents ?? null,
            operationalDate: f.operationalDate, userId: f.userId, idempotencyKey: f.idempotencyKey ?? null,
            groupId: f.groupId ?? null, refType: f.refType ?? null, refId: f.refId ?? null, purchaseLineId: f.purchaseLineId ?? null,
          },
        })
      );
    }
  }
  return { criados, repetido: false };
}

/** Mostra o saldo que vai ficar ANTES de confirmar (tela de saída/entrada). */
export async function preverSaldos(tx: Tx, linhas: { itemId: string; locationId?: string | null; quantity: Prisma.Decimal }[]) {
  const loc = await localPadrao(tx);
  const ids = [...new Set(linhas.map((l) => l.itemId))];
  const itens = new Map((await tx.stockItem.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, unit: true } })).map((i) => [i.id, i]));
  const saldos = await saldosDosItens(tx, ids);
  const acum = new Map<string, Prisma.Decimal>();
  return linhas.map((l) => {
    const it = itens.get(l.itemId);
    const s = saldos.get(l.itemId) ?? saldoVazio();
    const local = s.porLocal.find((p) => p.locationId === (l.locationId ?? loc.id));
    const atual = local?.utilizavel ?? ZERO;
    const total = (acum.get(l.itemId) ?? ZERO).add(l.quantity);
    acum.set(l.itemId, total);
    const ficara = atual.add(total);
    return { itemId: l.itemId, nome: it?.name ?? "?", unidade: it?.unit ?? "UN", atual: atual.toString(), ficara: ficara.toString(), negativo: ficara.lt(0) };
  });
}

// ---------------------------------------------------------------------------
// Estorno (a correção nunca apaga: cria um movimento contrário ligado ao original)
// ---------------------------------------------------------------------------

export async function atualizarStatusCompra(tx: Tx, orderId: string) {
  const o = await tx.stockPurchaseOrder.findUnique({ where: { id: orderId }, include: { lines: true } });
  if (!o || ["CANCELADO", "RASCUNHO"].includes(o.status)) return;
  const tudo = o.lines.every((l) => l.receivedQty.gte(l.orderedQty));
  const algo = o.lines.some((l) => l.receivedQty.gt(0));
  const novo = tudo ? "RECEBIDO" : algo ? "PARCIAL" : "PEDIDO";
  if (novo !== o.status) await tx.stockPurchaseOrder.update({ where: { id: orderId }, data: { status: novo } });
}

export async function estornarMovimento(tx: Tx, p: { movementId: string; userId: string; motivo: string }) {
  if (p.motivo.trim().length < 3) throw erro("MOTIVO_OBRIGATORIO", "Explique o motivo do estorno.");
  const base = await tx.stockMovement.findUnique({ where: { id: p.movementId } });
  if (!base) throw erro("NAO_ENCONTRADO", "Movimento não encontrado.");
  if (base.kind === "ESTORNO") throw erro("JA_E_ESTORNO", "Um estorno não pode ser estornado. Registre um novo lançamento.");
  if (base.refType === "PRODUCAO") throw erro("USE_ESTORNO_PRODUCAO", "Esse movimento veio de uma produção: estorne pela tela da produção (reverte insumos e produto final juntos).");
  const alvos = base.groupId && base.kind === "TRANSFERENCIA" ? await tx.stockMovement.findMany({ where: { groupId: base.groupId, kind: "TRANSFERENCIA" } }) : [base];
  return estornarVarios(tx, alvos.map((a) => a.id), p.userId, p.motivo.trim());
}

/** Estorna uma lista de movimentos de uma vez (usado também pelo estorno de produção e de baixa diária). */
export async function estornarVarios(tx: Tx, ids: string[], userId: string, motivo: string) {
  const movs = await tx.stockMovement.findMany({ where: { id: { in: ids } } });
  await travarItens(tx, movs.map((m) => m.itemId));
  const jaEstornados = await tx.stockMovement.count({ where: { reversesId: { in: ids } } });
  if (jaEstornados > 0) throw erro("JA_ESTORNADO", "Esse lançamento já foi estornado.");
  const delta = new Map<string, Prisma.Decimal>();
  for (const m of movs) {
    const k = `${m.itemId}|${m.locationId}|${m.lotId ?? ""}`;
    delta.set(k, (delta.get(k) ?? ZERO).add(m.quantity.neg()));
  }
  for (const [k, d] of delta) {
    if (d.gte(0)) continue;
    const [itemId, locationId, lotId] = k.split("|");
    const atual = (await tx.stockMovement.aggregate({ where: { itemId, locationId, lotId: lotId || null }, _sum: { quantity: true } }))._sum.quantity ?? ZERO;
    if (atual.add(d).lt(0)) {
      const it = await tx.stockItem.findUniqueOrThrow({ where: { id: itemId } });
      throw erro("ESTORNO_SEM_SALDO", `Não dá para estornar: parte de ${it.name} já foi usada ou vendida (saldo ${fmtQtd(atual, it.unit as Unidade)}). Faça uma contagem (Inventário) para acertar a diferença.`);
    }
  }
  const out = [];
  for (const m of movs) {
    out.push(
      await tx.stockMovement.create({
        data: {
          itemId: m.itemId, locationId: m.locationId, lotId: m.lotId, kind: "ESTORNO", quantity: m.quantity.neg(),
          reason: "ESTORNO", note: motivo, operationalDate: dataOperacional(), userId, reversesId: m.id, refType: m.refType, refId: m.refId,
          groupId: m.groupId, purchaseLineId: m.purchaseLineId,
        },
      })
    );
    if (m.purchaseLineId) {
      const linha = await tx.stockPurchaseLine.update({ where: { id: m.purchaseLineId }, data: { receivedQty: { increment: m.quantity.neg() } }, include: { order: true } });
      await atualizarStatusCompra(tx, linha.orderId);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Operações do dia a dia
// ---------------------------------------------------------------------------

export type LinhaEntrada = { itemId: string; quantity: Prisma.Decimal; unit?: Unidade; costCents?: number | null; lotCode?: string | null; expiresAt?: Date | null; lotExtra?: DadosLote; loteStatus?: "UTIL" | "QUARENTENA"; note?: string | null };

import { converter } from "@/lib/estoque-unidades";

/** Converte a quantidade digitada (ex.: 500 g) pra unidade de estoque do item (kg) — bloqueia peso↔volume. */
export async function quantidadeNaUnidadeDoItem(tx: Tx, itemId: string, qtd: Prisma.Decimal, unidade?: Unidade | null) {
  if (!unidade) return qtd;
  const it = await tx.stockItem.findUniqueOrThrow({ where: { id: itemId }, select: { unit: true, name: true } });
  try {
    return converter(qtd, unidade, it.unit as Unidade);
  } catch (e) {
    throw erro("UNIDADE_INCOMPATIVEL", `${it.name}: ${(e as Error).message}`);
  }
}

export async function registrarEntrada(tx: Tx, p: { userId: string; locationId?: string | null; origin?: string | null; operationalDate?: string | null; chave?: string | null; linhas: LinhaEntrada[]; purchaseLineId?: string | null; reason?: string | null; refType?: string | null; refId?: string | null }) {
  const loc = await escolherLocal(tx, p.locationId);
  const grupo = `ent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const linhas: LinhaMovimento[] = [];
  for (const [i, l] of p.linhas.entries()) {
    if (l.quantity.lte(0)) throw erro("QUANTIDADE_INVALIDA", "A quantidade da entrada precisa ser maior que zero.");
    linhas.push({
      itemId: l.itemId, locationId: loc.id, quantity: await quantidadeNaUnidadeDoItem(tx, l.itemId, l.quantity, l.unit), kind: "ENTRADA",
      reason: p.reason ?? "COMPRA", origin: p.origin ?? null, note: l.note ?? null, costCents: l.costCents ?? null,
      operationalDate: dataOperacional(p.operationalDate), userId: p.userId, idempotencyKey: p.chave ? `${p.chave}:${i}` : null,
      groupId: grupo, lotCode: l.lotCode, expiresAt: l.expiresAt, loteStatus: l.loteStatus, lotExtra: l.lotExtra, purchaseLineId: p.purchaseLineId ?? null, refType: p.refType ?? null, refId: p.refId ?? null,
    });
  }
  return aplicarMovimentos(tx, linhas);
}

export async function registrarSaida(tx: Tx, p: { userId: string; locationId?: string | null; reason: string; destination?: string | null; note?: string | null; operationalDate?: string | null; chave?: string | null; refType?: string | null; refId?: string | null; linhas: { itemId: string; quantity: Prisma.Decimal; unit?: Unidade; lotId?: string | null; note?: string | null }[] }) {
  const loc = await escolherLocal(tx, p.locationId);
  if (!(SAIDAS_COMUNS as readonly string[]).includes(p.reason) && p.reason !== "USO_DIARIO") throw erro("MOTIVO_INVALIDO", "Escolha o motivo da saída.");
  const destino = p.destination?.trim() || null;
  if (!destino && (SAIDAS_COM_DESTINO_OBRIGATORIO as readonly string[]).includes(p.reason)) throw erro("DESTINO_OBRIGATORIO", "Diga para onde foi (ex.: Frente da loja).");
  if (destino) {
    const d = await tx.stockDestination.findUnique({ where: { name: destino } });
    if (!d || !d.active) throw erro("DESTINO_INVALIDO", `O destino “${destino}” não está cadastrado. Escolha um da lista ou peça ao Gestor para cadastrar.`);
  }
  const grupo = `sai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const linhas: LinhaMovimento[] = [];
  for (const [i, l] of p.linhas.entries()) {
    if (l.quantity.lte(0)) throw erro("QUANTIDADE_INVALIDA", "A quantidade da saída precisa ser maior que zero.");
    linhas.push({
      itemId: l.itemId, locationId: loc.id, quantity: (await quantidadeNaUnidadeDoItem(tx, l.itemId, l.quantity, l.unit)).neg(), kind: "SAIDA",
      reason: p.reason, destination: destino, note: l.note ?? p.note ?? null, operationalDate: dataOperacional(p.operationalDate), userId: p.userId,
      idempotencyKey: p.chave ? `${p.chave}:${i}` : null, groupId: grupo, lotId: l.lotId ?? null, refType: p.refType ?? null, refId: p.refId ?? null,
    });
  }
  return aplicarMovimentos(tx, linhas);
}

/** Devolução de cliente: entra como saldo utilizável depois da conferência (quem registra já conferiu). */
export async function registrarDevolucaoCliente(tx: Tx, p: { userId: string; locationId?: string | null; itemId: string; quantity: Prisma.Decimal; note?: string | null; chave?: string | null }) {
  const loc = await escolherLocal(tx, p.locationId);
  return aplicarMovimentos(tx, [{ itemId: p.itemId, locationId: loc.id, quantity: p.quantity, kind: "ENTRADA", reason: "DEVOLUCAO_CLIENTE", note: p.note ?? null, operationalDate: dataOperacional(), userId: p.userId, idempotencyKey: p.chave ?? null }]);
}

export async function registrarTransferencia(tx: Tx, p: { userId: string; origemId: string; destinoId: string; itemId: string; quantity: Prisma.Decimal; unit?: Unidade; note?: string | null; chave?: string | null }) {
  if (p.origemId === p.destinoId) throw erro("LOCAIS_IGUAIS", "Origem e destino precisam ser diferentes.");
  const origem = await escolherLocal(tx, p.origemId);
  const destino = await escolherLocal(tx, p.destinoId);
  const qtd = await quantidadeNaUnidadeDoItem(tx, p.itemId, p.quantity, p.unit);
  if (qtd.lte(0)) throw erro("QUANTIDADE_INVALIDA", "A quantidade precisa ser maior que zero.");
  await travarItens(tx, [p.itemId]);
  const partes = await alocarSaida(tx, p.itemId, origem.id, qtd);
  const grupo = `trf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const linhas: LinhaMovimento[] = [];
  partes.forEach((pt, i) => {
    const base = { itemId: p.itemId, kind: "TRANSFERENCIA" as const, reason: "TRANSFERENCIA", note: p.note ?? null, operationalDate: dataOperacional(), userId: p.userId, groupId: grupo, lotId: pt.lotId, refType: "TRANSFERENCIA", refId: grupo };
    linhas.push({ ...base, locationId: origem.id, quantity: pt.quantity.neg(), idempotencyKey: p.chave ? `${p.chave}:o${i}` : null });
    linhas.push({ ...base, locationId: destino.id, quantity: pt.quantity, idempotencyKey: p.chave ? `${p.chave}:d${i}` : null });
  });
  return aplicarMovimentos(tx, linhas);
}
