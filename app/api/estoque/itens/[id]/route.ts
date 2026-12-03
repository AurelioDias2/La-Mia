import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { itemEdicaoSchema } from "@/lib/estoque-validations";
import { editarItem, fichaDoItem } from "@/lib/estoque-itens";
import { podeGerir, veCustos } from "@/lib/estoque-permissoes";
import { erro } from "@/lib/estoque-core";

export const GET = rota("OPERADOR", null, async ({ params, nivel }) => {
  const f = await fichaDoItem(prisma, params.id, veCustos(nivel));
  if (!f) throw erro("NAO_ENCONTRADO", "Item não encontrado.");
  return f;
});
export const PATCH = rota("OPERADOR", itemEdicaoSchema, async ({ params, data, userId, nivel }) => {
  await transacao((tx) => editarItem(tx, params.id, userId, podeGerir(nivel), data));
});
