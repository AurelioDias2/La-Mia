import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { pedidoTransferenciaSchema } from "@/lib/estoque-validations";
import { listarTransferencias, pedirTransferencia } from "@/lib/estoque-transferencias";

export const GET = rota("OPERADOR", null, async ({ url }) => ({ transferencias: await listarTransferencias(prisma, { status: url.searchParams.get("status") }) }));
export const POST = rota("OPERADOR", pedidoTransferenciaSchema, async ({ data, userId }) => {
  const t = await transacao((tx) => pedirTransferencia(tx, { userId, fromLocationId: data.fromLocationId, toLocationId: data.toLocationId, note: data.note, linhas: data.linhas }));
  return { id: t.id, numero: t.number };
});
