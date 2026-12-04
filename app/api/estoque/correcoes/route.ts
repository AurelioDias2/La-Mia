import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { correcaoPedidoSchema } from "@/lib/estoque-validations";
import { listarCorrecoes, pedirCorrecao } from "@/lib/estoque-correcoes";
import { podeGerir } from "@/lib/estoque-permissoes";

export const GET = rota("OPERADOR", null, async ({ url, nivel, userId }) => ({ correcoes: await listarCorrecoes(prisma, { status: url.searchParams.get("status"), userId: podeGerir(nivel) ? null : userId }) }));
export const POST = rota("OPERADOR", correcaoPedidoSchema, async ({ data, userId }) => {
  const c = await transacao((tx) => pedirCorrecao(tx, { userId, movementId: data.movementId, correctQty: data.correctQty, reason: data.reason, observation: data.observation }));
  return { id: c.id };
});
