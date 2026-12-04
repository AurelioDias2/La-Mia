import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { minhasMovimentacoes } from "@/lib/estoque-extrato";

export const GET = rota("OPERADOR", null, async ({ url, userId }) => ({ movimentos: await minhasMovimentacoes(prisma, { userId, de: url.searchParams.get("de"), ate: url.searchParams.get("ate") }) }));
