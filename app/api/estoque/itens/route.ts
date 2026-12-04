import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { itemSchema } from "@/lib/estoque-validations";
import { buscarItens, criarItem } from "@/lib/estoque-itens";
import { podeGerir, veCustos } from "@/lib/estoque-permissoes";
import { erro } from "@/lib/estoque-core";

const ATIVO = ["ATIVOS", "INATIVOS", "TODOS"] as const;
export const GET = rota("OPERADOR", null, async ({ url, nivel }) => {
  const g = (k: string) => url.searchParams.get(k) || null;
  const ativo = ATIVO.find((a) => a === g("ativo")) ?? "ATIVOS";
  const itens = await buscarItens(prisma, { q: g("q"), type: g("type") as never, category: g("category"), supplierId: g("supplierId"), locationId: g("locationId"), ativo, zerados: g("zerados") === "1", abaixoMinimo: g("abaixoMinimo") === "1", limite: Math.min(Number(g("limite")) || 100, 500) }, veCustos(nivel));
  const categorias = (await prisma.stockItem.findMany({ where: { category: { not: null } }, distinct: ["category"], select: { category: true }, orderBy: { category: "asc" } })).map((c) => c.category);
  return { itens, categorias };
});

export const POST = rota("OPERADOR", itemSchema, async ({ data, userId, nivel }) => {
  // Mínimo, custo, alvo e controle de lote são do Gestor.
  const gestao = data.costCents !== null || data.minQty !== null || data.targetQty !== null || data.safetyQty !== null || data.maxQty !== null || data.criticalQty !== null || data.leadTimeDays != null || data.shelfLifeAfterOpeningDays != null || data.trackLots === true || data.controlled === false;
  if (gestao && !podeGerir(nivel)) throw erro("SO_GESTOR", "Só o Gestor define custo, mínimo, estoque-alvo e controle de lote. Cadastre o item e peça ao Gestor.");
  const item = await transacao((tx) => criarItem(tx, {
    userId, name: data.name, type: data.type, unit: data.unit, category: data.category, aliases: data.aliases, codigos: data.codigos, costCents: data.costCents,
    minQty: data.minQty, targetQty: data.targetQty, safetyQty: data.safetyQty, controlled: data.controlled, trackLots: data.trackLots, supplierId: podeGerir(nivel) ? data.supplierId : null,
    packagings: data.packagings, variantOfId: data.variantOfId, subcategory: data.subcategory, brand: data.brand, description: data.description, notes: data.notes, storageCondition: data.storageCondition,
    shelfLifeAfterOpeningDays: data.shelfLifeAfterOpeningDays, maxQty: data.maxQty, criticalQty: data.criticalQty, leadTimeDays: data.leadTimeDays, defaultLocationId: data.defaultLocationId, permitirNomeIgual: data.permitirNomeIgual,
    saldoInicial: data.saldoInicial ? { quantity: data.saldoInicial.quantity, locationId: data.saldoInicial.locationId, lotCode: data.saldoInicial.lotCode, expiresAt: data.saldoInicial.expiresAt ? new Date(`${data.saldoInicial.expiresAt}T00:00:00.000Z`) : null } : null,
  }));
  return { id: item.id, internalCode: item.internalCode };
});
