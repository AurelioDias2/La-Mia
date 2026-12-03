import { rota, transacao } from "@/lib/estoque-http";
import { estornoSchema } from "@/lib/estoque-validations";
import { estornarMovimento } from "@/lib/estoque-core";

// Correção autorizada: o original fica preservado e o estorno aponta pra ele.
export const POST = rota("GESTOR", estornoSchema, async ({ data, userId }) => { await transacao((tx) => estornarMovimento(tx, { movementId: data.movementId, userId, motivo: data.motivo })); });
