import { Prisma, StockItemType } from "@prisma/client";
import type { Celula, Documento, Secao } from "@/lib/exportacao";
import { dataOperacional, isoDia, saldosDosItens, saldoVazio, ROTULO_MOTIVO, type Tx } from "@/lib/estoque-core";
import { chegadasPendentes, listarAlertas, sugerirCompras } from "@/lib/estoque-compras";
import { acuracia } from "@/lib/estoque-inventario";
import { ROTULO_PERDA } from "@/lib/estoque-perdas";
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
  { id: "abc", nome: "Curva ABC (o que mais consome valor)", custo: true },
  { id: "giro", nome: "Giro de estoque", custo: false },
  { id: "cobertura", nome: "Cobertura (quantos dias dura)", custo: false },
  { id: "acuracidade", nome: "Acurácia do inventário", custo: false },
  { id: "capital", nome: "Capital parado no estoque", custo: true },
  { id: "perdas", nome: "Perdas por motivo e item", custo: false },
  { id: "destinos", nome: "Saídas por destino (para onde foi)", custo: false },
  { id: "previsao", nome: "Previsão de ruptura e compra", custo: false },
] as const;
export type IdRelatorio = (typeof RELATORIOS)[number]["id"];

export type FiltrosRelatorio = { de?: Date; ate?: Date; itemId?: string | null; category?: string | null; type?: StockItemType | null; supplierId?: string | null; locationId?: string | null; diasValidade?: number };

const q = (v: Prisma.Decimal.Value | null | undefined, un?: string) => (v === null || v === undefined ? "" : fmtQtd(v, un as Unidade | undefined));
const dia = (d: Date | null | undefined) => (d ? isoDia(d).split("-").reverse().join("/") : "");
const hora = (d: Date) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(d);
const dinheiro = (c: number | null | undefined) => (c === null || c === undefined ? "" : { c });


const ROTULO_TIPO: Record<string, string> = { GERAL: "Geral", PARCIAL: "Parcial", ROTATIVA: "Rotativa" };
const pct = (v: number | null) => (v === null ? "" : `${(Math.round(v * 10) / 10).toString().replace(".", ",")}%`);
const num1 = (v: number | null) => (v === null ? "" : (Math.round(v * 10) / 10).toString().replace(".", ","));
const custoUnit = (i: { avgCostCents: number | null; costCents: number | null }) => i.avgCostCents ?? i.costCents;
const MOTIVOS_CONSUMO = ["USO_LOJA", "USO_AVULSO", "VENDA_MANUAL", "USO_DIARIO", "EVENTO", "CORTESIA", "DOACAO", "DEGUSTACAO", "CONSUMO_INTERNO"];

/** O que realmente saiu pra uso no período (venda, uso, baixa diária, degustação, consumo interno e produção). Perda e vencimento ficam de fora; estornados não contam. */
async function consumoNoPeriodo(tx: Tx, itemIds: string[] | undefined, de: Date, ate: Date) {
  const g = await tx.stockMovement.groupBy({
    by: ["itemId"], _sum: { quantity: true },
    where: { operationalDate: { gte: de, lte: ate }, reversedBy: null, reversesId: null, ...(itemIds ? { itemId: { in: itemIds } } : {}), OR: [{ kind: "PRODUCAO_CONSUMO" }, { kind: "SAIDA", reason: { in: MOTIVOS_CONSUMO } }] },
  });
  return new Map(g.map((x) => [x.itemId, (x._sum.quantity ?? ZERO).abs()]));
}

function semPermissaoDeCustos(titulo: string, nomeArquivo: string): Documento {
  return { modulo: "Estoque", titulo, nomeArquivo, secoes: [{ tipo: "texto", paragrafos: ["Esse relatório mostra valores em dinheiro, então só o Gestor e a Administração veem."] }] };
}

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
      return [dia(m.operationalDate), hora(m.createdAt), m.kind === "ESTORNO" ? "Estorno" : (ROTULO_MOTIVO[m.reason ?? ""] ?? m.kind), m.location.name, m.lot?.code ?? "", m.quantity.gt(0) ? q(m.quantity) : "", m.quantity.lt(0) ? q(m.quantity.abs()) : "", q(saldo), m.userId ? users.get(m.userId) ?? "" : "sistema", m.refType ? `${m.refType} ${m.refId?.slice(0, 8) ?? ""}` : "", m.destination ?? "", m.note ?? ""];
    });
    return {
      ...base, titulo: `Kardex — ${it.name} (${ROTULO_UNIDADE[it.unit as Unidade]})`, subtitulo: `${dia(de)} a ${dia(ate)}`, nomeArquivo: nomeArq(`kardex-${it.internalCode}`),
      secoes: [
        { tipo: "linhas", linhas: [{ rotulo: "Saldo inicial", valor: q(antes) }, { rotulo: "Saldo final", valor: q(saldo), destaque: true }] },
        { tipo: "tabela", colunas: [{ titulo: "Dia" }, { titulo: "Registrado" }, { titulo: "Motivo" }, { titulo: "Local" }, { titulo: "Lote" }, { titulo: "Entrada" }, { titulo: "Saída" }, { titulo: "Saldo" }, { titulo: "Usuário" }, { titulo: "Origem" }, { titulo: "Destino" }, { titulo: "Obs.", peso: 2 }], linhas },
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

  if (id === "abc") {
    if (!verCustos) return semPermissaoDeCustos("Curva ABC", nomeArq("abc"));
    const itens = await tx.stockItem.findMany({ where: { ...whereItens(f), controlled: true } });
    const consumo = await consumoNoPeriodo(tx, itens.map((i) => i.id), de, ate);
    const com: { i: (typeof itens)[number]; qtd: Prisma.Decimal; valor: number }[] = [];
    const semCusto: string[] = [];
    for (const i of itens) {
      const qtd = consumo.get(i.id);
      if (!qtd || qtd.isZero()) continue;
      const c = custoUnit(i);
      if (c === null) { semCusto.push(i.name); continue; }
      com.push({ i, qtd, valor: Math.round(Number(qtd) * c) });
    }
    com.sort((a, b) => b.valor - a.valor);
    const total = com.reduce((a, x) => a + x.valor, 0);
    let acum = 0;
    const cont = { A: 0, B: 0, C: 0 };
    const linhas = com.map((x, n) => {
      const antes = total ? (acum / total) * 100 : 0; // a classe é decidida pelo que já tinha acumulado: o 1º item sempre é A
      acum += x.valor;
      const classe = antes < 80 ? "A" : antes < 95 ? "B" : "C";
      cont[classe] += 1;
      return [n + 1, x.i.name, classe, q(x.qtd, x.i.unit), { c: x.valor }, pct(total ? (x.valor / total) * 100 : null), pct(total ? (acum / total) * 100 : null)] as Celula[];
    });
    return {
      ...base, titulo: "Curva ABC", subtitulo: `Consumo em valor de ${dia(de)} a ${dia(ate)} (A = os itens que somam até 80% do valor, B = até 95%, C = o resto)`, nomeArquivo: nomeArq("abc"),
      secoes: [
        { tipo: "linhas", linhas: [{ rotulo: "Valor total consumido", valor: { c: total }, destaque: true }, { rotulo: "Itens classe A / B / C", valor: `${cont.A} / ${cont.B} / ${cont.C}` }, { rotulo: "Itens com consumo mas sem custo cadastrado (fora da conta)", valor: semCusto.length }] },
        { tipo: "tabela", colunas: [{ titulo: "#" }, { titulo: "Item", peso: 3 }, { titulo: "Classe" }, { titulo: "Consumo" }, { titulo: "Valor", dinheiro: true }, { titulo: "% do total" }, { titulo: "% acumulado" }], linhas },
        ...(semCusto.length ? [{ tipo: "texto" as const, titulo: "Sem custo cadastrado", paragrafos: [semCusto.join(", ")] }] : []),
      ],
    };
  }

  if (id === "giro") {
    const itens = await tx.stockItem.findMany({ where: { ...whereItens(f), controlled: true }, orderBy: { name: "asc" } });
    const ids = itens.map((i) => i.id);
    const dias = Math.max(1, Math.round((ate.getTime() - de.getTime()) / 86400000) + 1);
    const [ini, fim] = await Promise.all([saldosDosItens(tx, ids, f.locationId ?? undefined, new Date(de.getTime() - 86400000)), saldosDosItens(tx, ids, f.locationId ?? undefined, ate)]);
    const consumo = await consumoNoPeriodo(tx, ids, de, ate);
    const linhas: Celula[][] = [];
    for (const i of itens) {
      const c = consumo.get(i.id) ?? ZERO;
      const medio = Number((ini.get(i.id) ?? saldoVazio()).fisico.add((fim.get(i.id) ?? saldoVazio()).fisico).div(2));
      if (c.isZero() && medio <= 0) continue;
      const giro = medio > 0 ? Number(c) / medio : null;
      linhas.push([i.name, ROTULO_UNIDADE[i.unit as Unidade], q(medio.toString(), i.unit), q(c, i.unit), num1(giro), giro && giro > 0 ? num1(dias / giro) : "sem consumo"]);
    }
    return {
      ...base, titulo: "Giro de estoque", subtitulo: `${dia(de)} a ${dia(ate)} (${dias} dias). Giro = consumo ÷ estoque médio; dias de estoque = período ÷ giro`, nomeArquivo: nomeArq("giro"),
      secoes: [{ tipo: "tabela", colunas: [{ titulo: "Item", peso: 3 }, { titulo: "Un." }, { titulo: "Estoque médio" }, { titulo: "Consumo no período" }, { titulo: "Giro" }, { titulo: "Dias de estoque" }], linhas }],
    };
  }

  if (id === "cobertura") {
    const itens = await tx.stockItem.findMany({ where: { ...whereItens(f), controlled: true, active: true }, orderBy: { name: "asc" } });
    const ids = itens.map((i) => i.id);
    const janela = 30;
    const desde = new Date(hoje.getTime() - (janela - 1) * 86400000);
    const [saldos, consumo] = await Promise.all([saldosDosItens(tx, ids, f.locationId ?? undefined), consumoNoPeriodo(tx, ids, desde, hoje)]);
    const linhas: Celula[][] = [];
    const ordem: { dias: number; linha: Celula[] }[] = [];
    for (const i of itens) {
      const disp = (saldos.get(i.id) ?? saldoVazio()).disponivel;
      const porDia = (consumo.get(i.id) ?? ZERO).div(janela);
      const dias = porDia.gt(0) ? Number(disp.div(porDia)) : null;
      const situacao = dias === null ? "Sem consumo nos últimos 30 dias" : dias < 3 ? "Acaba em menos de 3 dias" : dias < 7 ? "Acaba em menos de 1 semana" : "";
      ordem.push({ dias: dias ?? Number.MAX_SAFE_INTEGER, linha: [i.name, q(disp, i.unit), porDia.gt(0) ? q(porDia, i.unit) : "", dias === null ? "" : num1(dias), situacao] });
    }
    ordem.sort((a, b) => a.dias - b.dias);
    for (const o of ordem) linhas.push(o.linha);
    return {
      ...base, titulo: "Cobertura de estoque", subtitulo: `Quantos dias o disponível dura no ritmo dos últimos ${janela} dias (do mais urgente ao menos)`, nomeArquivo: nomeArq("cobertura"),
      secoes: [{ tipo: "tabela", colunas: [{ titulo: "Item", peso: 3 }, { titulo: "Disponível" }, { titulo: "Consumo por dia" }, { titulo: "Dias que dura" }, { titulo: "Situação", peso: 2 }], linhas }],
    };
  }

  if (id === "acuracidade") {
    const contagens = await tx.stockCount.findMany({
      where: { createdAt: { gte: de, lt: new Date(ate.getTime() + 86400000) }, status: { in: ["EM_REVISAO", "APLICADA"] }, ...(f.locationId ? { locationId: f.locationId } : {}) },
      include: { location: true, lines: { include: { item: true } } }, orderBy: { number: "asc" },
    });
    const erros = new Map<string, { nome: string; vezes: number; contagens: number }>();
    let totalContadas = 0, totalCertas = 0;
    const linhas = contagens.map((c) => {
      const a = acuracia(c.lines);
      totalContadas += a.contadas; totalCertas += a.certas;
      for (const l of c.lines) {
        if (l.countedQty === null) continue;
        const [contado, esperado] = l.firstQty !== null ? [l.firstQty, l.firstExpectedQty ?? l.expectedQty] : [l.countedQty, l.expectedQty];
        const e = erros.get(l.itemId) ?? { nome: l.item.name, vezes: 0, contagens: 0 };
        e.contagens += 1; if (!contado.equals(esperado)) e.vezes += 1;
        erros.set(l.itemId, e);
      }
      return [`#${c.number}`, dia(c.createdAt), c.location.name, ROTULO_TIPO[c.kind] ?? c.kind, c.blind ? "Sim" : "Não", a.contadas, a.certas, pct(a.pct)] as Celula[];
    });
    const reincidentes = [...erros.values()].filter((e) => e.vezes > 0).sort((x, y) => y.vezes - x.vezes || x.nome.localeCompare(y.nome, "pt-BR")).slice(0, 30);
    return {
      ...base, titulo: "Acurácia do inventário", subtitulo: `${dia(de)} a ${dia(ate)}. Acurácia = itens em que a primeira contagem bateu exatamente com o sistema`, nomeArquivo: nomeArq("acuracidade"),
      secoes: [
        { tipo: "linhas", linhas: [{ rotulo: "Acurácia geral no período", valor: totalContadas ? pct((totalCertas / totalContadas) * 100) : "sem contagens", destaque: true }, { rotulo: "Itens contados", valor: totalContadas }, { rotulo: "Itens que bateram", valor: totalCertas }] },
        { tipo: "tabela", titulo: "Por contagem", colunas: [{ titulo: "Contagem" }, { titulo: "Abertura" }, { titulo: "Local" }, { titulo: "Tipo" }, { titulo: "Cega" }, { titulo: "Contados" }, { titulo: "Bateram" }, { titulo: "Acurácia" }], linhas },
        { tipo: "tabela", titulo: "Itens que mais divergem (onde o sistema e a prateleira não batem)", colunas: [{ titulo: "Item", peso: 3 }, { titulo: "Contagens" }, { titulo: "Com diferença" }], linhas: reincidentes.map((e) => [e.nome, e.contagens, e.vezes]) },
      ],
    };
  }

  if (id === "capital") {
    if (!verCustos) return semPermissaoDeCustos("Capital parado no estoque", nomeArq("capital"));
    const diasParado = 60;
    const limite = new Date(hoje.getTime() - diasParado * 86400000);
    const itens = await tx.stockItem.findMany({ where: { ...whereItens(f), controlled: true }, orderBy: { name: "asc" } });
    const ids = itens.map((i) => i.id);
    const saldos = await saldosDosItens(tx, ids, f.locationId ?? undefined);
    const saidas = await tx.stockMovement.groupBy({ by: ["itemId"], _max: { operationalDate: true }, where: { itemId: { in: ids }, quantity: { lt: 0 }, kind: { not: "TRANSFERENCIA" } } });
    const ultimaSaida = new Map(saidas.map((x) => [x.itemId, x._max.operationalDate]));
    const porCategoria = new Map<string, number>();
    const parados: { nome: string; fisico: Prisma.Decimal; un: string; valor: number; ultima: Date | null }[] = [];
    let total = 0, semCusto = 0;
    for (const i of itens) {
      const fisico = (saldos.get(i.id) ?? saldoVazio()).fisico;
      if (!fisico.gt(0)) continue;
      const c = custoUnit(i);
      if (c === null) { semCusto += 1; continue; }
      const valor = Math.round(Number(fisico) * c);
      total += valor;
      porCategoria.set(i.category ?? "Sem categoria", (porCategoria.get(i.category ?? "Sem categoria") ?? 0) + valor);
      const ultima = ultimaSaida.get(i.id) ?? null;
      if (!ultima || ultima < limite) parados.push({ nome: i.name, fisico, un: i.unit, valor, ultima });
    }
    parados.sort((a, b) => b.valor - a.valor);
    const totalParado = parados.reduce((a, x) => a + x.valor, 0);
    return {
      ...base, titulo: "Capital parado no estoque", subtitulo: `Posição de hoje, ${dia(hoje)}. “Parado” = com saldo e sem nenhuma saída há ${diasParado} dias ou mais`, nomeArquivo: nomeArq("capital"),
      secoes: [
        { tipo: "linhas", linhas: [{ rotulo: "Valor total em estoque", valor: { c: total }, destaque: true }, { rotulo: `Valor parado (sem saída há ${diasParado}+ dias)`, valor: { c: totalParado } }, { rotulo: "Parado sobre o total", valor: total ? pct((totalParado / total) * 100) : "" }, { rotulo: "Itens com saldo e sem custo cadastrado (fora da conta)", valor: semCusto }] },
        { tipo: "barras", titulo: "Valor por categoria", barras: [...porCategoria.entries()].sort((a, b) => b[1] - a[1]).map(([rotulo, centavos]) => ({ rotulo, centavos })) },
        { tipo: "tabela", titulo: "Itens parados", colunas: [{ titulo: "Item", peso: 3 }, { titulo: "Saldo" }, { titulo: "Valor", dinheiro: true }, { titulo: "Última saída" }], linhas: parados.map((x) => [x.nome, q(x.fisico, x.un), { c: x.valor }, x.ultima ? dia(x.ultima) : "nunca saiu"]) },
      ],
    };
  }

  if (id === "destinos") {
    const movs = await tx.stockMovement.findMany({
      where: { kind: "SAIDA", operationalDate: { gte: de, lte: ate }, reversedBy: null, reversesId: null, ...(f.itemId ? { itemId: f.itemId } : {}) },
      select: { itemId: true, quantity: true, destination: true, reason: true, item: { select: { name: true, unit: true, category: true } } },
    });
    const filtradas = movs.filter((m) => !f.category || m.item.category === f.category);
    const SEM = "(não informado)";
    const porDestino = new Map<string, number>();
    const porDestinoItem = new Map<string, { destino: string; nome: string; un: string; qtd: Prisma.Decimal }>();
    for (const m of filtradas) {
      const d = m.destination ?? SEM;
      porDestino.set(d, (porDestino.get(d) ?? 0) + 1);
      const k = `${d}|${m.itemId}`;
      const g = porDestinoItem.get(k) ?? { destino: d, nome: m.item.name, un: m.item.unit, qtd: ZERO };
      g.qtd = g.qtd.add(m.quantity.abs());
      porDestinoItem.set(k, g);
    }
    return {
      ...base, titulo: "Saídas por destino", subtitulo: `${dia(de)} a ${dia(ate)} (saídas estornadas não contam)`, nomeArquivo: nomeArq("saidas-destino"),
      secoes: [
        { tipo: "tabela", titulo: "Resumo", colunas: [{ titulo: "Destino", peso: 3 }, { titulo: "Saídas" }], linhas: [...porDestino.entries()].sort((a, b) => b[1] - a[1]).map(([d, n]) => [d, n] as Celula[]) },
        { tipo: "tabela", titulo: "O que foi para cada destino", colunas: [{ titulo: "Destino", peso: 2 }, { titulo: "Item", peso: 3 }, { titulo: "Quantidade" }], linhas: [...porDestinoItem.values()].sort((a, b) => a.destino.localeCompare(b.destino) || a.nome.localeCompare(b.nome)).map((g) => [g.destino, g.nome, q(g.qtd, g.un)] as Celula[]) },
      ],
    };
  }

  if (id === "perdas") {
    const perdas = await tx.stockLoss.findMany({ where: { operationalDate: { gte: de, lte: ate }, status: "EFETIVADA", ...(f.itemId ? { itemId: f.itemId } : {}) }, orderBy: { operationalDate: "asc" } });
    const itens = new Map((await tx.stockItem.findMany({ where: { id: { in: [...new Set(perdas.map((x) => x.itemId))] } }, select: { id: true, name: true, unit: true, category: true } })).map((x) => [x.id, x]));
    const filtradas = perdas.filter((x) => (!f.category || itens.get(x.itemId)?.category === f.category));
    const porMotivo = new Map<string, { n: number; valor: number; semValor: number }>();
    const porItem = new Map<string, { nome: string; un: string; qtd: Prisma.Decimal; n: number; valor: number }>();
    let total = 0;
    for (const x of filtradas) {
      const m = porMotivo.get(x.reason) ?? { n: 0, valor: 0, semValor: 0 };
      m.n += 1; if (x.costCents !== null) { m.valor += x.costCents; total += x.costCents; } else m.semValor += 1;
      porMotivo.set(x.reason, m);
      const it = itens.get(x.itemId);
      const g = porItem.get(x.itemId) ?? { nome: it?.name ?? "?", un: it?.unit ?? "UN", qtd: ZERO, n: 0, valor: 0 };
      g.qtd = g.qtd.add(x.quantity); g.n += 1; g.valor += x.costCents ?? 0;
      porItem.set(x.itemId, g);
    }
    return {
      ...base, titulo: "Perdas", subtitulo: `${dia(de)} a ${dia(ate)} (só perdas efetivadas; as aguardando aprovação ou recusadas não entram)`, nomeArquivo: nomeArq("perdas"),
      secoes: [
        { tipo: "linhas", linhas: [{ rotulo: "Perdas registradas", valor: filtradas.length, destaque: true }, ...(verCustos ? [{ rotulo: "Valor perdido", valor: { c: total } }] : [])] },
        { tipo: "tabela", titulo: "Por motivo", colunas: [{ titulo: "Motivo", peso: 2 }, { titulo: "Ocorrências" }, ...(verCustos ? [{ titulo: "Valor", dinheiro: true }] : [])], linhas: [...porMotivo.entries()].sort((a, b) => b[1].n - a[1].n).map(([k, v]) => [ROTULO_PERDA[k] ?? k, v.n, ...(verCustos ? [{ c: v.valor }] : [])] as Celula[]) },
        { tipo: "tabela", titulo: "Por item", colunas: [{ titulo: "Item", peso: 3 }, { titulo: "Quantidade" }, { titulo: "Ocorrências" }, ...(verCustos ? [{ titulo: "Valor", dinheiro: true }] : [])], linhas: [...porItem.values()].sort((a, b) => b.valor - a.valor || b.n - a.n).map((g) => [g.nome, q(g.qtd, g.un), g.n, ...(verCustos ? [{ c: g.valor }] : [])] as Celula[]) },
      ],
    };
  }

  if (id === "previsao") {
    // Projeta o consumo dos últimos 30 dias pra frente. Não conhece sazonalidade, encomendas nem promoções: é uma estimativa, não uma garantia.
    const cobrir = Math.min(Math.max(f.diasValidade ?? 30, 1), 365);
    const janela = 30;
    const itens = await tx.stockItem.findMany({ where: { ...whereItens(f), controlled: true, active: true }, orderBy: { name: "asc" } });
    const ids = itens.map((i) => i.id);
    const dd = (n: number) => new Date(hoje.getTime() - n * 86400000);
    const [saldos, atual, anterior, chegadas] = await Promise.all([
      saldosDosItens(tx, ids, f.locationId ?? undefined), consumoNoPeriodo(tx, ids, dd(janela - 1), hoje), consumoNoPeriodo(tx, ids, dd(2 * janela - 1), dd(janela)), chegadasPendentes(tx, ids),
    ]);
    const linhas: { quando: number; linha: Celula[] }[] = [];
    for (const i of itens) {
      const consumo = atual.get(i.id) ?? ZERO;
      if (consumo.isZero()) continue;
      const porDia = consumo.div(janela);
      const disp = (saldos.get(i.id) ?? saldoVazio()).disponivel;
      const diasAteAcabar = Number(disp.div(porDia));
      const acaba = new Date(hoje.getTime() + Math.floor(Math.max(0, diasAteAcabar)) * 86400000);
      const ch = chegadas.get(i.id) ?? [];
      const aCaminho = ch.reduce((a, c) => a.add(c.pendente), ZERO);
      const primeira = ch.map((c) => c.previsto).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
      const comprar = porDia.mul(cobrir).sub(disp).sub(aCaminho);
      const ant = anterior.get(i.id) ?? ZERO;
      const variacao = ant.gt(0) ? ((Number(consumo) - Number(ant)) / Number(ant)) * 100 : null;
      let aviso = "";
      if (aCaminho.gt(0) && primeira && primeira > acaba) aviso = "Acaba antes do pedido chegar";
      else if (aCaminho.isZero() && diasAteAcabar < cobrir) aviso = "Sem pedido a caminho";
      else if (aCaminho.gt(0) && ch.some((c) => c.atrasado)) aviso = "Pedido atrasado";
      linhas.push({ quando: diasAteAcabar, linha: [i.name, q(disp, i.unit), q(porDia, i.unit), num1(diasAteAcabar), dia(acaba), aCaminho.gt(0) ? `${q(aCaminho, i.unit)}${primeira ? ` até ${dia(primeira)}` : ""}` : "", comprar.gt(0) ? q(comprar, i.unit) : "", variacao === null ? "sem base" : `${variacao > 0 ? "+" : ""}${num1(variacao)}%`, aviso] });
    }
    linhas.sort((a, b) => a.quando - b.quando);
    return {
      ...base, titulo: "Previsão de ruptura e compra", nomeArquivo: nomeArq("previsao"),
      subtitulo: `Se o consumo dos últimos ${janela} dias continuar, quando cada item acaba e quanto comprar para cobrir ${cobrir} dias (já descontando o disponível e o que está a caminho). Estimativa: não considera sazonalidade nem encomendas`,
      secoes: [{ tipo: "tabela", colunas: [{ titulo: "Item", peso: 3 }, { titulo: "Disponível" }, { titulo: "Consumo por dia" }, { titulo: "Dias que dura" }, { titulo: "Acaba em" }, { titulo: "A caminho", peso: 2 }, { titulo: "Comprar" }, { titulo: "Consumo vs. 30 dias antes" }, { titulo: "Aviso", peso: 2 }], linhas: linhas.map((l) => l.linha) }],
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

