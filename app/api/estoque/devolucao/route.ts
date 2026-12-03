import { rota, transacao } from "@/lib/estoque-http";
import { devolucaoSchema } from "@/lib/estoque-validations";
import { registrarDevolucaoCliente } from "@/lib/estoque-core";

export const POST = rota("OPERADOR", devolucaoSchema, async ({ data, userId }) => {
  await transacao((tx) => registrarDevolucaoCliente(tx, { userId, itemId: data.itemId, quantity: data.quantity, note: data.note, chave: data.chave, locationId: data.locationId }));
});
