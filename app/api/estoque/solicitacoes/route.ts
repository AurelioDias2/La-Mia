import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { solicitacaoSchema } from "@/lib/estoque-validations";
import { listarSolicitacoes, solicitar } from "@/lib/estoque-solicitacoes";
import { ehAdmin } from "@/lib/estoque-permissoes";

// A Administração vê todos os pedidos; os demais só os seus.
export const GET = rota("OPERADOR", null, async ({ url, nivel, userId }) => ({ solicitacoes: await listarSolicitacoes(prisma, { status: url.searchParams.get("status"), userId: ehAdmin(nivel) ? null : userId }) }));
// Administração exclui na hora; Gestor adiciona na hora; os demais criam um pedido que a Administração aprova.
export const POST = rota("OPERADOR", solicitacaoSchema, async ({ data, userId, nivel }) => transacao((tx) => solicitar(tx, { userId, nivel, kind: data.kind, targetId: data.targetId, payload: data.kind === "OUTRO" ? { texto: data.payload?.texto } : data.payload, reason: data.reason })));
