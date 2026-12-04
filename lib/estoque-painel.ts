import { Prisma } from "@prisma/client";
import { dataOperacional, isoDia, type Tx } from "@/lib/estoque-core";
import { pendenciasDeFechamento } from "@/lib/estoque-baixa";
import { consultarEstoque, ROTULO_SITUACAO, type Situacao } from "@/lib/estoque-situacao";
import { ROTULO_PERDA } from "@/lib/estoque-perdas";
import { D, ZERO } from "@/lib/estoque-unidades";

export type FiltroPainel = { de?: string | null; ate?: string | null; locationId?: string | null; category?: string | null; supplierId?: string | null };

/**
 * Painel da Administração. Cada indicador traz um `href` para a lista que o explica (detalhar até o item/lote/movimento).
 * Filtros: período, setor/local, categoria e fornecedor. Valores em R$ só existem aqui (nível Gestor+).
 */
export async function painelAdmin(tx: Tx, f: FiltroPainel) {
  const hoje = dataOperacional();
  const ate = f.ate ? dataOperacional(f.ate) : hoje;
  const de = f.de ? dataOperacional(f.de) : new Date(ate.getTime() - 29 * 86400000);
  const linhas = await consultarEstoque(tx, { category: f.category, supplierId: f.supplierId, locationId: f.locationId, ativo: "ATIVOS" }, true);
  const controlados = linhas.filter((l) => l.controlled);
  const porSituacao: Record<string, number> = {};
  for (const l of controlados) if (l.situacao) porSituacao[l.situacao] = (porSituacao[l.situacao] ?? 0) + 1;
  const valorEstoque = controlados.reduce((a, l) => a + (l.valorCents ?? 0), 0);

  const ids = controlados.map((l) => l.id);
  const mov: Prisma.StockMovementWhereInput = { itemId: { in: ids }, operationalDate: { gte: de, lte: ate }, reversedBy: null, kind: { not: "ESTORNO" }, ...(f.locationId ? { locationId: f.locationId } : {}) };
  const movs = await tx.stockMovement.findMany({ where: mov, select: { itemId: true, kind: true, reason: true, quantity: true, costCents: true } });
  const nomes = new Map(controlados.map((l) => [l.id, l.name]));
  const entradas = movs.filter((m) => m.kind === "ENTRADA").length;
  const saidas = movs.filter((m) => m.kind === "SAIDA" || m.kind === "PRODUCAO_CONSUMO");
  const consumo = new Map<string, Prisma.Decimal>();
  for (const m of saidas.filter((m) => m.reason !== "PERDA" && m.reason !== "VENCIMENTO" && m.reason !== "AVARIA")) consumo.set(m.itemId, (consumo.get(m.itemId) ?? ZERO).add(m.quantity.abs()));
  const maisConsumidos = [...consumo.entries()].sort((a, b) => b[1].comparedTo(a[1])).slice(0, 8).map(([id, q]) => ({ itemId: id, nome: nomes.get(id) ?? "?", quantidade: q.toString() }));

  const perdas = await tx.stockLoss.findMany({ where: { status: "EFETIVADA", operationalDate: { gte: de, lte: ate }, itemId: { in: ids }, ...(f.locationId ? { locationId: f.locationId } : {}) }, select: { itemId: true, reason: true, costCents: true } });
  const perdasPorMotivo = new Map<string, { qtd: number; cents: number }>();
  for (const p of perdas) { const g = perdasPorMotivo.get(p.reason) ?? { qtd: 0, cents: 0 }; g.qtd++; g.cents += p.costCents ?? 0; perdasPorMotivo.set(p.reason, g); }

  const vencendo = controlados.filter((l) => l.proximaValidade && (new Date(`${l.proximaValidade}T00:00:00.000Z`).getTime() - hoje.getTime()) / 86400000 <= 15);
  const [notasPend, perdasPend, correcoesPend, baixaPend, contagens] = await Promise.all([
    tx.stockInvoice.count({ where: { status: { in: ["RASCUNHO", "EM_CONFERENCIA"] } } }),
    tx.stockLoss.count({ where: { status: "PENDENTE" } }),
    tx.stockCorrection.count({ where: { status: "PENDENTE" } }),
    pendenciasDeFechamento(tx, 7),
    tx.stockCount.count({ where: { status: "EM_REVISAO" } }),
  ]);
  const semMinimo = controlados.filter((l) => l.pendencias.includes("SEM_MINIMO"));
  return {
    periodo: { de: isoDia(de), ate: isoDia(ate) },
    indicadores: {
      itensAtivos: { valor: linhas.length, href: "/estoque/itens" },
      valorEstoqueCents: { valor: valorEstoque, href: "/estoque/relatorios?tipo=posicao" },
      semEstoque: { valor: porSituacao.SEM_ESTOQUE ?? 0, href: "/estoque/itens?situacao=SEM_ESTOQUE" },
      criticos: { valor: porSituacao.CRITICO ?? 0, href: "/estoque/itens?situacao=CRITICO" },
      baixos: { valor: porSituacao.BAIXO ?? 0, href: "/estoque/itens?situacao=BAIXO" },
      excessivos: { valor: porSituacao.EXCESSIVO ?? 0, href: "/estoque/itens?situacao=EXCESSIVO" },
      semMinimo: { valor: semMinimo.length, href: "/estoque/itens?pendencia=1" },
      vencendoEm15Dias: { valor: vencendo.length, href: "/estoque/relatorios?tipo=validade" },
      notasAguardando: { valor: notasPend, href: "/estoque/notas?status=EM_CONFERENCIA" },
      baixasPendentes: { valor: baixaPend.length, href: "/estoque/baixa-diaria" },
      perdasPendentes: { valor: perdasPend, href: "/estoque/perdas?status=PENDENTE" },
      correcoesPendentes: { valor: correcoesPend, href: "/estoque/correcoes" },
      contagensEmRevisao: { valor: contagens, href: "/estoque/inventario" },
      movimentacoes: { valor: movs.length, entradas, saidas: saidas.length, href: "/estoque/relatorios?id=kardex" },
      perdasNoPeriodoCents: { valor: perdas.reduce((a, p) => a + (p.costCents ?? 0), 0), quantidade: perdas.length, href: "/estoque/perdas" },
    },
    situacao: Object.entries(porSituacao).map(([k, v]) => ({ situacao: k, rotulo: ROTULO_SITUACAO[k as Situacao], quantidade: v })),
    maisConsumidos,
    perdasPorMotivo: [...perdasPorMotivo.entries()].map(([m, g]) => ({ motivo: m, rotulo: ROTULO_PERDA[m] ?? m, quantidade: g.qtd, valorCents: g.cents })).sort((a, b) => b.valorCents - a.valorCents),
    atencao: controlados.filter((l) => ["SEM_ESTOQUE", "CRITICO", "BAIXO"].includes(l.situacao ?? "")).slice(0, 12).map((l) => ({ itemId: l.id, nome: l.name, situacao: l.situacao, disponivel: l.disponivel, unidade: l.unit })),
    valorPorCategoria: Object.entries(controlados.reduce<Record<string, number>>((a, l) => { const c = l.category ?? "Sem categoria"; a[c] = (a[c] ?? 0) + (l.valorCents ?? 0); return a; }, {})).map(([categoria, valorCents]) => ({ categoria, valorCents })).sort((a, b) => b.valorCents - a.valorCents),
  };
}

export { D };
