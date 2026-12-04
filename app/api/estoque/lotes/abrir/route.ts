import { rota, transacao } from "@/lib/estoque-http";
import { abrirEmbalagemSchema } from "@/lib/estoque-validations";
import { abrirEmbalagem } from "@/lib/estoque-lotes";

export const POST = rota("OPERADOR", abrirEmbalagemSchema, async ({ data, userId }) => transacao((tx) => abrirEmbalagem(tx, { userId, lotId: data.lotId, quantity: data.quantity, locationId: data.locationId, chave: data.chave, dias: data.dias })));
