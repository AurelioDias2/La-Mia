import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { contagemSchema } from "@/lib/estoque-validations";
import { abrirContagem, listarContagens } from "@/lib/estoque-inventario";

export const GET = rota("OPERADOR", null, async () => ({ contagens: await listarContagens(prisma) }));
export const POST = rota("OPERADOR", contagemSchema, async ({ data, userId }) => {
  const c = await transacao((tx) => abrirContagem(tx, { userId, locationId: data.locationId, category: data.category }));
  return { id: c.id, numero: c.number };
});
