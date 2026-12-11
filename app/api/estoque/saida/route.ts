import { rota, transacao } from "@/lib/estoque-http";
import { saidaSchema } from "@/lib/estoque-validations";
import { registrarSaida } from "@/lib/estoque-core";

export const POST = rota("OPERADOR", saidaSchema, async ({ data, userId }) => {
  const r = await transacao((tx) => registrarSaida(tx, { userId, locationId: data.locationId, reason: data.reason, destination: data.destination, note: data.note, operationalDate: data.dia, chave: data.chave, linhas: data.linhas }));
  return { ok: true, repetido: r.repetido, linhas: r.criados.length };
});
