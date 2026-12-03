import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { ordemSchema } from "@/lib/estoque-validations";
import { criarOrdem, listarOrdens } from "@/lib/estoque-producao";
import { veCustos } from "@/lib/estoque-permissoes";

export const GET = rota("OPERADOR", null, async ({ url, nivel }) => {
  const st = url.searchParams.get("status");
  return { ordens: await listarOrdens(prisma, { status: st ? st.split(",") : undefined, limite: 80 }, veCustos(nivel)) };
});
export const POST = rota("PRODUCAO", ordemSchema, async ({ data, userId }) => {
  const o = await transacao((tx) => criarOrdem(tx, { userId, recipeId: data.recipeId, batches: data.batches, locationId: data.locationId, plannedFor: data.plannedFor, chave: data.chave, note: data.note }));
  return { id: o.id, numero: o.number };
});
