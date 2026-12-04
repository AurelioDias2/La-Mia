import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { consultarEstoque, type Situacao } from "@/lib/estoque-situacao";
import { veCustos } from "@/lib/estoque-permissoes";

const SITUACOES = ["SEM_ESTOQUE", "CRITICO", "BAIXO", "NORMAL", "EXCESSIVO", "SEM_MINIMO", "ATENCAO"];
/** Consulta de estoque: situação, próxima validade, nº de lotes e pendências por item. */
export const GET = rota("OPERADOR", null, async ({ url, nivel }) => {
  const g = (k: string) => url.searchParams.get(k) || null;
  const sit = g("situacao");
  const ativo = g("ativo") === "INATIVOS" ? "INATIVOS" : g("ativo") === "TODOS" ? "TODOS" : "ATIVOS";
  const linhas = await consultarEstoque(prisma, { q: g("q"), category: g("category"), supplierId: g("supplierId"), locationId: g("locationId"), situacao: sit && SITUACOES.includes(sit) ? (sit as Situacao | "ATENCAO") : null, ativo, pendencia: g("pendencia") === "1" }, veCustos(nivel));
  const categorias = (await prisma.stockItem.findMany({ where: { category: { not: null } }, distinct: ["category"], select: { category: true }, orderBy: { category: "asc" } })).map((c) => c.category);
  return { itens: linhas.slice(0, 500), total: linhas.length, categorias };
});
