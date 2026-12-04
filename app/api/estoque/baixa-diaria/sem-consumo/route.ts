import { rota, transacao } from "@/lib/estoque-http";
import { semConsumoSchema } from "@/lib/estoque-validations";
import { marcarSemConsumo } from "@/lib/estoque-baixa";

export const POST = rota("OPERADOR", semConsumoSchema, async ({ data, userId }) => { await transacao((tx) => marcarSemConsumo(tx, { userId, dia: data.dia, locationId: data.locationId, nota: data.nota })); });
