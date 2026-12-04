import { Prisma } from "@prisma/client";
import { dataOperacional, saldosDosItens, saldoVazio, validadeEfetiva, type Saldo, type Tx } from "@/lib/estoque-core";
import { D, ZERO, type Unidade } from "@/lib/estoque-unidades";

export type Situacao = "SEM_ESTOQUE" | "CRITICO" | "BAIXO" | "NORMAL" | "EXCESSIVO" | "SEM_MINIMO";
export const ROTULO_SITUACAO: Record<Situacao, string> = {
  SEM_ESTOQUE: "Sem estoque", CRITICO: "Crítico", BAIXO: "Baixo", NORMAL: "Normal", EXCESSIVO: "Excessivo", SEM_MINIMO: "Mínimo não definido",
};

/**
 * Classificação automática, com prioridade para não haver status conflitantes:
 * sem estoque (disponível 0) > crítico (até o limite crítico) > baixo (até o mínimo) > excessivo (acima do máximo) > normal.
 * Sem mínimo (nem limite crítico) definido: “mínimo não definido” — é pendência de cadastro; o sistema não inventa parâmetro.
 */
export function classificar(p: { disponivel: Prisma.Decimal; min?: Prisma.Decimal | null; max?: Prisma.Decimal | null; critico?: Prisma.Decimal | null }): Situacao {
  if (p.disponivel.lte(0)) return "SEM_ESTOQUE";
  if (p.critico && p.disponivel.lte(p.critico)) return "CRITICO";
  if (p.min && p.disponivel.lte(p.min)) return "BAIXO";
  if (p.max && p.disponivel.gt(p.max)) return "EXCESSIVO";
  if (!p.min && !p.critico) return "SEM_MINIMO";
  return "NORMAL";
}

export type ResumoLotes = { lotes: number; proximaValidade: string | null; semValidade: number; vencidos: number };

/** Por item: quantos lotes têm saldo, a próxima validade (a efetiva, entre os utilizáveis) e se há lote sem validade ou vencido. */
export async function resumoDosLotes(tx: Tx, itemIds: string[]): Promise<Map<string, ResumoLotes>> {
  const mapa = new Map<string, ResumoLotes>();
  if (!itemIds.length) return mapa;
  const grupos = await tx.stockMovement.groupBy({ by: ["itemId", "lotId"], where: { itemId: { in: itemIds }, lotId: { not: null } }, _sum: { quantity: true } });
  const vivos = grupos.filter((g) => (g._sum.quantity ?? ZERO).gt(0));
  const lotes = new Map((vivos.length ? await tx.stockLot.findMany({ where: { id: { in: vivos.map((g) => g.lotId as string) } } }) : []).map((l) => [l.id, l]));
  const hoje = dataOperacional();
  for (const g of vivos) {
    const l = lotes.get(g.lotId as string);
    if (!l) continue;
    const r = mapa.get(g.itemId) ?? { lotes: 0, proximaValidade: null, semValidade: 0, vencidos: 0 };
    r.lotes++;
    const v = validadeEfetiva(l);
    if (!v) r.semValidade++;
    else if (v < hoje) r.vencidos++;
    else if (l.status === "UTIL" && (!r.proximaValidade || v.toISOString().slice(0, 10) < r.proximaValidade)) r.proximaValidade = v.toISOString().slice(0, 10);
    mapa.set(g.itemId, r);
  }
  return mapa;
}

export type Pendencia = "SEM_MINIMO" | "SEM_LOTE" | "SEM_VALIDADE";
export const ROTULO_PENDENCIA: Record<Pendencia, string> = { SEM_MINIMO: "Sem estoque mínimo", SEM_LOTE: "Saldo sem lote", SEM_VALIDADE: "Lote sem validade" };

/**
 * Cadastros antigos incompletos continuam valendo (nada é zerado nem inventado): só ficam sinalizados pra regularizar
 * por conferência física. Perecível sem lote/validade não é liberado automaticamente: aparece como pendência.
 */
export async function pendenciasDosItens(tx: Tx, itens: { id: string; controlled: boolean; trackLots: boolean; minQty: Prisma.Decimal | null; criticalQty?: Prisma.Decimal | null }[], saldos: Map<string, Saldo>, lotes: Map<string, ResumoLotes>) {
  const semLote = new Map<string, Prisma.Decimal>();
  const comLote = itens.filter((i) => i.trackLots && i.controlled);
  if (comLote.length) {
    for (const g of await tx.stockMovement.groupBy({ by: ["itemId"], where: { itemId: { in: comLote.map((i) => i.id) }, lotId: null }, _sum: { quantity: true } })) semLote.set(g.itemId, g._sum.quantity ?? ZERO);
  }
  const out = new Map<string, Pendencia[]>();
  for (const i of itens) {
    const p: Pendencia[] = [];
    if (i.controlled && !i.minQty && !i.criticalQty) p.push("SEM_MINIMO");
    if (i.trackLots && i.controlled) {
      if ((semLote.get(i.id) ?? ZERO).gt(0)) p.push("SEM_LOTE");
      if ((lotes.get(i.id)?.semValidade ?? 0) > 0) p.push("SEM_VALIDADE");
    }
    if (p.length) out.set(i.id, p);
  }
  return out;
}

export type LinhaConsulta = {
  id: string; internalCode: string; name: string; category: string | null; subcategory: string | null; unit: Unidade; active: boolean; controlled: boolean;
  fisico: string; reservado: string; bloqueado: string; disponivel: string; situacao: Situacao | null; minimo: string | null; maximo: string | null; ideal: string | null;
  proximaValidade: string | null; lotes: number; pendencias: Pendencia[]; fornecedor: string | null; valorCents: number | null;
};

export type FiltroConsulta = { q?: string | null; category?: string | null; supplierId?: string | null; situacao?: Situacao | "ATENCAO" | null; locationId?: string | null; ativo?: "ATIVOS" | "INATIVOS" | "TODOS"; pendencia?: boolean };

/** Consulta de estoque: uma linha por produto, com situação, próxima validade e número de lotes. */
export async function consultarEstoque(tx: Tx, f: FiltroConsulta, verCustos: boolean): Promise<LinhaConsulta[]> {
  const { normalizarBusca } = await import("@/lib/estoque-unidades");
  const where: Prisma.StockItemWhereInput = {};
  if (f.ativo !== "TODOS") where.active = f.ativo === "INATIVOS" ? false : true;
  if (f.category) where.category = f.category;
  if (f.supplierId) where.OR = [{ preferredSupplierId: f.supplierId }, { supplierItems: { some: { supplierId: f.supplierId } } }];
  const termo = f.q?.trim() ?? "";
  if (termo) {
    const { variacoesDeCodigo } = await import("@/lib/estoque-core");
    const codigos = await tx.stockItemCode.findMany({ where: { code: { in: variacoesDeCodigo(termo.replace(/\s+/g, "")) } }, select: { itemId: true } });
    const palavras = normalizarBusca(termo).split(" ").filter(Boolean);
    where.AND = [{ OR: [{ id: { in: codigos.map((c) => c.itemId) } }, { AND: palavras.map((w) => ({ searchText: { contains: w } })) }] }];
  }
  const itens = await tx.stockItem.findMany({ where, include: { preferredSupplier: true }, orderBy: { name: "asc" } });
  const ids = itens.map((i) => i.id);
  const [saldos, lotes] = await Promise.all([saldosDosItens(tx, ids, f.locationId ?? undefined), resumoDosLotes(tx, ids)]);
  const pend = await pendenciasDosItens(tx, itens, saldos, lotes);
  let linhas: LinhaConsulta[] = itens.map((i) => {
    const s = saldos.get(i.id) ?? saldoVazio();
    const sit = i.controlled ? classificar({ disponivel: s.disponivel, min: i.minQty, max: i.maxQty, critico: i.criticalQty }) : null;
    const custo = i.avgCostCents ?? i.costCents;
    return {
      id: i.id, internalCode: i.internalCode, name: i.name, category: i.category, subcategory: i.subcategory, unit: i.unit as Unidade, active: i.active, controlled: i.controlled,
      fisico: s.fisico.toString(), reservado: s.reservado.toString(), bloqueado: s.indisponivel.toString(), disponivel: s.disponivel.toString(), situacao: sit,
      minimo: i.minQty?.toString() ?? null, maximo: i.maxQty?.toString() ?? null, ideal: i.targetQty?.toString() ?? null,
      proximaValidade: lotes.get(i.id)?.proximaValidade ?? null, lotes: lotes.get(i.id)?.lotes ?? 0, pendencias: pend.get(i.id) ?? [], fornecedor: i.preferredSupplier?.name ?? null,
      valorCents: verCustos && custo != null ? D(s.utilizavel).mul(custo).round().toNumber() : null,
    };
  });
  if (f.locationId) linhas = linhas.filter((l) => !D(l.fisico).isZero());
  if (f.situacao === "ATENCAO") linhas = linhas.filter((l) => l.situacao && ["SEM_ESTOQUE", "CRITICO", "BAIXO"].includes(l.situacao));
  else if (f.situacao) linhas = linhas.filter((l) => l.situacao === f.situacao);
  if (f.pendencia) linhas = linhas.filter((l) => l.pendencias.length > 0);
  return linhas;
}

/** Lotes com saldo que vencem (validade efetiva) em até `dias` dias — inclui os já vencidos com saldo. */
export async function lotesAVencer(tx: Tx, dias: number) {
  const grupos = await tx.stockMovement.groupBy({ by: ["lotId"], where: { lotId: { not: null } }, _sum: { quantity: true } });
  const vivos = grupos.filter((g) => (g._sum.quantity ?? ZERO).gt(0)).map((g) => g.lotId as string);
  if (!vivos.length) return [];
  const hoje = dataOperacional();
  const limite = new Date(hoje.getTime() + dias * 86400000);
  const lotes = await tx.stockLot.findMany({ where: { id: { in: vivos }, status: "UTIL", item: { active: true } }, include: { item: { select: { name: true, unit: true } } } });
  return lotes
    .map((l) => ({ l, v: validadeEfetiva(l) }))
    .filter((x): x is { l: (typeof lotes)[number]; v: Date } => !!x.v && x.v <= limite)
    .map(({ l, v }) => ({ lotId: l.id, itemId: l.itemId, item: l.item.name, lote: l.code, validade: v.toISOString().slice(0, 10), vencido: v < hoje, saldo: (grupos.find((g) => g.lotId === l.id)?._sum.quantity ?? ZERO).toString(), unidade: l.item.unit }))
    .sort((a, b) => a.validade.localeCompare(b.validade));
}
