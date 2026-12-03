import { rota, transacao } from "@/lib/estoque-http";
import { codigoSchema } from "@/lib/estoque-validations";
import { adicionarCodigo, removerCodigo } from "@/lib/estoque-itens";

export const POST = rota("OPERADOR", codigoSchema, async ({ params, data, userId }) => { await transacao((tx) => adicionarCodigo(tx, params.id, userId, data.code, data.kind)); });
export const DELETE = rota("GESTOR", null, async ({ params, url, userId }) => { await transacao((tx) => removerCodigo(tx, params.id, userId, url.searchParams.get("codeId") ?? "")); });
