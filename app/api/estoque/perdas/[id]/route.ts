import { rota, transacao } from "@/lib/estoque-http";
import { perdaAcaoSchema } from "@/lib/estoque-validations";
import { resolverPerda } from "@/lib/estoque-perdas";

export const POST = rota("GESTOR", perdaAcaoSchema, async ({ params, data, userId }) => { await transacao((tx) => resolverPerda(tx, { id: params.id, userId, aprovar: data.aprovar, nota: data.nota })); });
