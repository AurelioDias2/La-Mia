import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { rascunhoSchema } from "@/lib/estoque-validations";
import { apagarRascunho, lerRascunho, salvarRascunho } from "@/lib/estoque-baixa";

export const GET = rota("OPERADOR", null, async ({ url, userId }) => ({ rascunho: await lerRascunho(prisma, { userId, kind: "BAIXA_DIARIA", scope: url.searchParams.get("scope") ?? "" }) }));
export const PUT = rota("OPERADOR", rascunhoSchema, async ({ data, userId }) => { await salvarRascunho(prisma, { userId, kind: data.kind, scope: data.scope, payload: data.payload }); });
export const DELETE = rota("OPERADOR", null, async ({ url, userId }) => { await apagarRascunho(prisma, { userId, kind: "BAIXA_DIARIA", scope: url.searchParams.get("scope") ?? "" }); });
