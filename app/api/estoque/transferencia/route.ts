import { rota, transacao } from "@/lib/estoque-http";
import { transferenciaSchema } from "@/lib/estoque-validations";
import { registrarTransferencia } from "@/lib/estoque-core";

export const POST = rota("OPERADOR", transferenciaSchema, async ({ data, userId }) => { await transacao((tx) => registrarTransferencia(tx, { userId, ...data })); });
