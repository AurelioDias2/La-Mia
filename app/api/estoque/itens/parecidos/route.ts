import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { itensParecidos } from "@/lib/estoque-itens";

export const GET = rota("OPERADOR", null, async ({ url }) => ({ itens: await itensParecidos(prisma, url.searchParams.get("nome") ?? "", url.searchParams.get("ignorar") || undefined) }));
