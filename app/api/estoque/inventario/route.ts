import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { contagemSchema } from "@/lib/estoque-validations";
import { abrirContagem, listarContagens } from "@/lib/estoque-inventario";
import { podeGerir } from "@/lib/estoque-permissoes";

export const GET = rota("OPERADOR", null, async ({ nivel }) => ({ contagens: await listarContagens(prisma, { gestor: podeGerir(nivel) }) }));
export const POST = rota("OPERADOR", contagemSchema, async ({ data, userId }) => {
  const c = await transacao((tx) => abrirContagem(tx, { userId, locationId: data.locationId, category: data.category, blind: data.blind, kind: data.kind, itemIds: data.itemIds, quantidade: data.quantidade }));
  return { id: c.id, numero: c.number };
});
