import { rota, transacao } from "@/lib/estoque-http";
import { correcaoAcaoSchema } from "@/lib/estoque-validations";
import { resolverCorrecao } from "@/lib/estoque-correcoes";

export const POST = rota("GESTOR", correcaoAcaoSchema, async ({ params, data, userId }) => transacao((tx) => resolverCorrecao(tx, { id: params.id, userId, aprovar: data.aprovar, nota: data.nota })));
