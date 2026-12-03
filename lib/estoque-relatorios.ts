import { Prisma, StockItemType } from "@prisma/client";
import type { Documento, Secao } from "@/lib/exportacao";
import { dataOperacional, isoDia, saldosDosItens, saldoVazio, ROTULO_MOTIVO, type Tx } from "@/lib/estoque-core";
import { listarAlertas, sugerirCompras } from "@/lib/estoque-compras";
import { ZERO, ROTULO_UNIDADE, fmtQtd, type Unidade } from "@/lib/estoque-unidades";

export const RELATORIOS = [
  { id: "itens", nome: "Itens cadastrados", custo: false },
  { id: "posicao", nome: "Posição do estoque", custo: false },
  { id: "reposicao", nome: "Baixo estoque e reposição", custo: false },
  { id: "kardex", nome: "Kardex (movimentos do item)", custo: false },
  { id: "fechamento", nome: "Fechamento diário", custo: false },
  { id: "producao", nome: "Produção", custo: false },
  { id: "validade", nome: "Validade e rastreabilidade", custo: false },
  { id: "compras", nome: "Compras e inventário", custo: false },
] as const;
export type IdRelatorio = (typeof RELATORIOS)[number]["id"];

export type FiltrosRelatorio = { de?: Date; ate?: Date; itemId?: string | null; category?: string | null; type?: StockItemType | null; supplierId?: string | null; locationId?: string | null; diasValidade?: number };

const q = (v: Prisma.Decimal.Value | null | undefined, un?: string) => (v === null || v === undefined ? "" : fmtQtd(v, un as Unidade | undefined));
const dia = (d: Date | null | undefined) => (d ? isoDia(d).split("-").reverse().join("/") : "");
const hora = (d: Date) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(d);
const dinheiro = (c: number | null | undefined) => (c === null || c === undefined ? "" : { c });

function whereItens(f: FiltrosRelatorio): Prisma.StockItemWhereInput {
  return {
    ...(f.itemId ? { id: f.itemId } : {}), ...(f.category ? { category: f.category } : {}), ...(f.type ? { type: f.type } : {}),
    ...(f.supplierId ? { OR: [{ preferredSupplierId: f.supplierId }, { supplierItems: { some: { supplierId: f.supplierId } } }] } : {}),
  };
}

function resumoFiltros(f: FiltrosRelatorio, extras: string[] = []) {
  const p = [f.de && f.ate ? `Período: ${dia(f.de)} a ${dia(f.ate)}` : "", f.category ? `Categoria: ${f.category}` : "", f.type ? `Tipo: ${f.type}` : "", ...extras].filter(Boolean);
  return p.join(" · ") || undefined;
}

/**
 * Cada relatório vira um Documento (o mesmo que o Delivery usa): na tela, em CSV, Excel ou PDF.
 * Custos só aparecem para quem pode (Gestor/Admin): quem chama passa `verCustos`.
 */
export async function gerarRelatorio(tx: Tx, id: IdRelatorio, f: FiltrosRelatorio, verCustos: boolean): Promise<Documento> {
  const hoje = dataOperacional();
  const de = f.de ?? new Date(hoje.getTime() - 29 * 86400000);
  const ate = f.ate ?? hoje;
  const nomeArq = (b: string) => `estoque-${b}-${isoDia(hoje)}`;
  const base = { modulo: "Estoque" };

  if (id === "itens") {
    const itens = await tx.stockItem.findMany({ where: whereItens(f), include: { codes: true, preferredSupplier: true }, orderBy: { name: "asc" } });
    const colunas = [{ titulo: "Código interno" }, { titulo: "Nome", peso: 3 }, { titulo: "Tipo" }, { titulo: "Unidade" }, { titulo: "Categoria" }, { titulo: "Códigos de barras", peso: 2 }, { titulo: "Fornecedor" }, { titulo: "Mínimo" }, ...(verCustos ? [{ titulo: "Custo", dinheiro: true }] : []), { titulo: "Ativo" }];
    return { ...base, titulo: "Itens cadastrados", subtitulo: resumoFiltros({ ...f, de: undefined, ate: undefined }), nomeArquivo: nomeArq("itens"), secoes: [{ tipo: "tabela", colunas, linhas: itens.map((i) => [i.internalCode, i.name, i.type, ROTULO_UNIDADE[i.unit as Unidade], i.category ?? "", i.codes.filter((c) => c.kind !== "INTERNO").map((c) => c.code).join(" / "), i.preferredSupplier?.name ?? "", q(i.minQty), ...(verCustos ? [dinheiro(i.costCents)] : []), i.active ? "Sim" : "Não"]) }] };
  }

  if (id === "posicao") {
    const referencia = f.ate ?? hoje;
    const itens = await tx.stockItem.findMany({ where: { ...whereItens(f), controlled: true }, orderBy: { name: "asc" } });
    const saldos = await saldosDosItens(tx, itens.map((i) => i.id), f.locationId ?? undefined, f.ate ? referencia : undefined);
    let total = 0, semCusto = 0;
    const linhas = itens.map((i) => {
      const s = saldos.get(i.id) ?? saldoVazio();
      const valor = i.costCents !== null ? Math.round(Number(s.fisico) * i.costCents) : null;
      if (i.costCents === null) semCusto += 1; else total += valor ?? 0;
      return [i.internalCode, i.name, ROTULO_UNIDADE[i.unit as Unidade], q(s.fisico), q(s.reservado), q(s.utilizavel), q(s.disponivel), ...(verCustos ? [dinheiro(valor)] : [])] as (string | number | { c: number } | null)[];
    });
    const colunas = [{ titulo: "Código" }, { titulo: "Item", peso: 3 }, { titulo: "Un." }, { titulo: "Físico" }, { titulo: "Reservado" }, { titulo: "Utilizável" }, { titulo: "Disponível" }, ...(verCustos ? [{ titulo: "Valor", dinheiro: true }] : [])];
    const secoes: Secao[] = [{ tipo: "tabela", colunas, linhas }];
    if (verCustos) secoes.unshift({ tipo: "linhas", linhas: [{ rotulo: "Valor total do estoque", valor: { c: total }, destaque: true }, { rotulo: "Itens sem custo cadastrado (fora do total)", valor: semCusto }] });
    return { ...base, titulo: "Posição do estoque", subtitulo: `Data de referência: ${dia(referencia)}${f.ate ? " (reservas não entram em datas passadas)" : ""}`, nomeArquivo: nomeArq("posicao"), secoes };
  }

  if (id === "reposicao") {
    const alertas = await listarAlertas(tx);
    const sug = await sugerirCompras(tx, verCustos);
    const secoes: Secao[] = [{
      tipo: "tabela", titulo: "Itens no mínimo ou abaixo (zerados primeiro)",
      colunas: [{ titulo: "Item", peso: 3 }, { titulo: "Físico" }, { titulo: "Reservado" }, { titulo: "Disponível" }, { titulo: "Mínimo" }, { titulo: "Lotes possíveis" }, { titulo: "Fornecedor" }, { titulo: "Pedido aberto", peso: 2 }, { titulo: "Previsão" }],
      linhas: alertas.map((a) => [a.nome, q(a.fisico, a.unidade), q(a.reservado, a.unidade), q(a.disponivel, a.unidade), q(a.minimo, a.unidade), a.lotesPossiveis ?? "", a.fornecedor ?? "", a.pedidoAberto.map((p) => `#${p.numero} ${q(p.pendente, a.unidade)}${p.atrasado ? " ATRASADO" : ""}`).join(" · ") || "—", q(a.previsao, a.unidade)]),
    }];
    for (const g of sug) secoes.push({ tipo: "texto", titulo: `Pedido sugerido — ${g.fornecedor}`, paragrafos: g.texto.split("\n") });
    return { ...base, titulo: "Baixo estoque e reposição", subtitulo: `Posição em ${dia(hoje)}`, nomeArquivo: nomeArq("reposicao"), secoes };
  }

  if (id === "kardex") {
    if (!f.itemId) return { ...base, titulo: "Kardex", nomeArquivo: nomeArq("kardex"), secoes: [{ tipo: "texto", paragrafos: ["Escolha um item para ver o Kardex."] }] };
    const it = await tx.stockItem.findUniqueOrThrow({ where: { id: f.itemId } });
    const antes = (await tx.stockMovement.aggregate({ where: { itemId: it.id, operationalDate: { lt: de }, ...(f.locationId ? { locationId: f.locationId } : {}) }, _sum: { quantity: true } }))._sum.quantity ?? ZERO;
    const movs = await tx.stockMovement.findMany({ where: { itemId: it.id, operationalDate: { gte: de, lte: ate }, ...(f.locationId ? { locationId: f.locationId } : {}) }, orderBy: [{ operationalDate: "asc" }, { createdAt: "asc" }], include: { location: true, lot: true } });
    const users = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(movs.map((m) => m.userId).filter((x): x is string => !!x))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
    let saldo = antes;
    const linhas = movs.map((m) => {
      saldo = saldo.add(m.quantity);
      return [dia(m.operationalDate), hora(m.createdAt), m.kind === "ESTORNO" ? "Estorno" : (ROTULO_MOTIVO[m.reason ?? ""] ?? m.kind), m.location.name, m.lot?.code ?? "", m.quantity.gt(0) ? q(m.quantity) : "", m.quantity.lt(0) ? q(m.quantity.abs()) : "", q(saldo), m.userId ? users.get(m.userId) ?? "" : "sistema", m.refType ? `${m.refType} ${m.refId?.slice(0, 8) ?? ""}` : "", m.note ?? ""];
    });
    return {
      ...base, titulo: `Kardex — ${it.name} (${ROTULO_UNIDADE[it.unit as Unidade]})`, subtitulo: `${dia(de)} a ${dia(ate)}`, nomeArquivo: nomeArq(`kardex-${it.internalCode}`),
      secoes: [
        { tipo: "linhas", linhas: [{ rotulo: "Saldo inicial", valor: q(antes) }, { rotulo: "Saldo final", valor: q(saldo), destaque: true }] },
        { tipo: "tabela", colunas: [{ titulo: "Dia" }, { titulo: "Registrado" }, { titulo: "Motivo" }, { titulo: "Local" }, { titulo: "Lote" }, { titulo: "Entrada" }, { titulo: "Saída" }, { titulo: "Saldo" }, { titulo: "Usuário" }, { titulo: "Origem" }, { titulo: "Obs.", peso: 2 }], linhas },
      ],
    };
  }

  if (id === "fechamento") {
    const d = f.ate ?? hoje;
    const movs = await tx.stockMovement.findMany({ where: { operationalDate: d, ...(f.locationId ? { locationId: f.locationId } : {}), item: whereItens({ ...f, itemId: f.itemId }) }, include: { item: true }, orderBy: { createdAt: "asc" } });
    const porItem = new Map<string, { nome: string; un: Unidade; entrou: Prisma.Decimal; saiu: Prisma.Decimal; n: number }>();
    for (const m of movs) {
      const g = porItem.get(m.itemId) ?? { nome: m.item.name, un: m.item.unit as Unidade, entrou: ZERO, saiu: ZERO, n: 0 };
      if (m.quantity.gt(0)) g.entrou = g.entrou.add(m.quantity); else g.saiu = g.saiu.add(m.quantity.abs());
      g.n += 1;
      porItem.set(m.itemId, g);
    }
    return {
      ...base, titulo: "Fechamento diário", subtitulo: `Dia ${dia(d)}`, nomeArquivo: nomeArq(`fechamento-${isoDia(d)}`),
      secoes: [
        { tipo: "linhas", linhas: [{ rotulo: "Movimentos no dia", valor: movs.length }, { rotulo: "Itens movimentados", valor: porItem.size }] },
        { tipo: "tabela", titulo: "Por item", colunas: [{ titulo: "Item", peso: 3 }, { titulo: "Entrou" }, { titulo: "Saiu" }, { titulo: "Movimentos" }], linhas: [...porItem.values()].map((g) => [g.nome, q(g.entrou, g.un), q(g.saiu, g.un), g.n]) },
      ],
    };
  }

  if (id === "producao") {
    const ordens = await tx.stockProductionOrder.findMany({ where: { plannedFor: { gte: de, lte: ate }, ...(f.itemId ? { version: { recipe: { productItemId: f.itemId } } } : {}) }, orderBy: { number: "asc" }, include: { lines: { include: { item: true } }, version: { include: { recipe: { include: { productItem: true } } } } } });
    const linhas = ordens.map((o) => {
      const consumo = o.lines.map((l) => `${l.item.name} ${q(l.actualQty ?? l.plannedQty, l.item.unit)}`).join(", ");
      const custo = verCustos && o.status === "CONCLUIDA" && o.lines.every((l) => l.item.costCents !== null) ? Math.round(o.lines.reduce((a, l) => a + (l.item.costCents ?? 0) * Number(l.actualQty ?? l.plannedQty), 0)) : null;
      return [`#${o.number}`, dia(o.plannedFor), o.version.recipe.productItem.name, `v${o.version.version}`, o.status, q(o.plannedYield, o.version.recipe.productItem.unit), o.actualYield ? q(o.actualYield, o.version.recipe.productItem.unit) : "", o.actualYield ? q(o.plannedYield.sub(o.actualYield)) : "", consumo, o.varianceReason ?? "", ...(verCustos ? [dinheiro(custo)] : [])] as (string | number | { c: number } | null)[];
    });
    return {
      ...base, titulo: "Produção", subtitulo: `${dia(de)} a ${dia(ate)}`, nomeArquivo: nomeArq("producao"),
      secoes: [{ tipo: "tabela", colunas: [{ titulo: "Ordem" }, { titulo: "Dia" }, { titulo: "Produto", peso: 2 }, { titulo: "Receita" }, { titulo: "Status" }, { titulo: "Previsto" }, { titulo: "Real" }, { titulo: "Perda" }, { titulo: "Consumido", peso: 3 }, { titulo: "Motivo da diferença", peso: 2 }, ...(verCustos ? [{ titulo: "Custo estimado", dinheiro: true }] : [])], linhas }],
    };
  }

  if (id === "validade") {
    const limite = new Date(hoje.getTime() + (f.diasValidade ?? 30) * 86400000);
    const lotes = await tx.stockLot.findMany({ where: { item: whereItens(f), OR: [{ expiresAt: { lte: limite } }, { status: { not: "UTIL" } }] }, include: { item: true }, orderBy: { expiresAt: "asc" } });
    const porLote = await tx.stockMovement.groupBy({ by: ["lotId"], where: { lotId: { in: lotes.map((l) => l.id) } }, _sum: { quantity: true } });
    const saldo = new Map(porLote.map((g) => [g.lotId, g._sum.quantity ?? ZERO]));
    const linhas = lotes.filter((l) => (saldo.get(l.id) ?? ZERO).gt(0)).map((l) => [l.item.name, l.code, dia(l.expiresAt), l.status !== "UTIL" ? (l.status === "QUARENTENA" ? "Quarentena" : "Descartado") : l.expiresAt && l.expiresAt < hoje ? "VENCIDO" : "A vencer", q(saldo.get(l.id), l.item.unit), l.producedByOrderId ? "Produzido" : "Comprado"]);
    const rastreio = await tx.stockMovement.findMany({ where: { refType: "PRODUCAO", lotId: { not: null }, operationalDate: { gte: de, lte: ate } }, include: { item: true, lot: true }, orderBy: { createdAt: "asc" }, take: 500 });
    return {
      ...base, titulo: "Validade e rastreabilidade", subtitulo: `Lotes vencidos, em quarentena ou vencendo em até ${f.diasValidade ?? 30} dias`, nomeArquivo: nomeArq("validade"),
      secoes: [
        { tipo: "tabela", titulo: "Lotes", colunas: [{ titulo: "Item", peso: 3 }, { titulo: "Lote" }, { titulo: "Validade" }, { titulo: "Situação" }, { titulo: "Saldo" }, { titulo: "Origem" }], linhas },
        { tipo: "tabela", titulo: `Rastreio de produção (${dia(de)} a ${dia(ate)}): lotes consumidos e produzidos`, colunas: [{ titulo: "Ordem" }, { titulo: "Item", peso: 3 }, { titulo: "Lote" }, { titulo: "Quantidade" }], linhas: rastreio.map((m) => [`#${m.refId?.slice(-6) ?? ""}`, m.item.name, m.lot?.code ?? "", q(m.quantity, m.item.unit)]) },
      ],
    };
  }

  // compras e inventário
  const pedidos = await tx.stockPurchaseOrder.findMany({ where: { createdAt: { gte: de, lt: new Date(ate.getTime() + 86400000) }, ...(f.supplierId ? { supplierId: f.supplierId } : {}) }, include: { supplier: true, lines: { include: { item: true } } }, orderBy: { number: "asc" } });
  const contagens = await tx.stockCount.findMany({ where: { createdAt: { gte: de, lt: new Date(ate.getTime() + 86400000) } }, include: { location: true, _count: { select: { lines: true } } }, orderBy: { number: "asc" } });
  const ajustes = await tx.stockMovement.findMany({ where: { kind: "AJUSTE_INVENTARIO", operationalDate: { gte: de, lte: ate } }, include: { item: true }, orderBy: { createdAt: "asc" } });
  return {
    ...base, titulo: "Compras e inventário", subtitulo: `${dia(de)} a ${dia(ate)}`, nomeArquivo: nomeArq("compras-inventario"),
    secoes: [
      { tipo: "tabela", titulo: "Pedidos de compra", colunas: [{ titulo: "Pedido" }, { titulo: "Fornecedor", peso: 2 }, { titulo: "Situação" }, { titulo: "Previsto" }, { titulo: "Itens (pedido/recebido)", peso: 4 }, ...(verCustos ? [{ titulo: "Total", dinheiro: true }] : [])],
        linhas: pedidos.map((o) => [`#${o.number}`, o.supplier.name, o.status, dia(o.expectedAt), o.lines.map((l) => `${l.item.name} ${q(l.orderedQty, l.item.unit)}/${q(l.receivedQty, l.item.unit)}`).join(" · "), ...(verCustos ? [dinheiro(o.lines.every((l) => l.unitCostCents !== null) ? Math.round(o.lines.reduce((a, l) => a + (l.unitCostCents ?? 0) * Number(l.orderedQty), 0)) : null)] : [])]) },
      { tipo: "tabela", titulo: "Contagens (inventário)", colunas: [{ titulo: "Contagem" }, { titulo: "Local" }, { titulo: "Situação" }, { titulo: "Itens" }, { titulo: "Abertura" }], linhas: contagens.map((c) => [`#${c.number}`, c.location.name, c.status, c._count.lines, dia(c.createdAt)]) },
      { tipo: "tabela", titulo: "Ajustes aprovados", colunas: [{ titulo: "Dia" }, { titulo: "Item", peso: 3 }, { titulo: "Ajuste" }, { titulo: "Obs.", peso: 3 }], linhas: ajustes.map((m) => [dia(m.operationalDate), m.item.name, q(m.quantity, m.item.unit), m.note ?? ""]) },
    ],
  };
}

