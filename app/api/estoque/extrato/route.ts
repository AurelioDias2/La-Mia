import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { extratoDoItem } from "@/lib/estoque-extrato";
import { erro } from "@/lib/estoque-core";
import { veCustos } from "@/lib/estoque-permissoes";

/** Extrato do item com saldo anterior/posterior. Histórico completo é do Gestor (o operador vê só as próprias movimentações). */
export const GET = rota("GESTOR", null, async ({ url, nivel }) => {
  const g = (k: string) => url.searchParams.get(k) || null;
  const itemId = g("itemId");
  if (!itemId) throw erro("ITEM_OBRIGATORIO", "Escolha o item.");
  return extratoDoItem(prisma, { itemId, de: g("de"), ate: g("ate"), locationId: g("locationId"), lotId: g("lotId"), tipo: g("tipo"), userId: g("userId") }, veCustos(nivel));
});
