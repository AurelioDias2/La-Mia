import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { baixaSchema, reabrirBaixaSchema } from "@/lib/estoque-validations";
import { baixaDoDia, confirmarBaixaDiaria, reabrirBaixaDiaria } from "@/lib/estoque-baixa";

export const GET = rota("OPERADOR", null, async ({ url }) => baixaDoDia(prisma, url.searchParams.get("dia"), url.searchParams.get("local")));
export const POST = rota("OPERADOR", baixaSchema, async ({ data, userId }) => {
  const r = await transacao((tx) => confirmarBaixaDiaria(tx, { userId, dia: data.dia, chave: data.chave, permitirRepetir: data.permitirRepetir, locationId: data.locationId, linhas: data.linhas }));
  return { ok: true, repetido: r.repetido, linhas: r.criados.length };
});
export const DELETE = rota("GESTOR", reabrirBaixaSchema, async ({ data, userId }) => { await transacao((tx) => reabrirBaixaDiaria(tx, { userId, dia: data.dia, motivo: data.motivo, locationId: data.locationId })); });
