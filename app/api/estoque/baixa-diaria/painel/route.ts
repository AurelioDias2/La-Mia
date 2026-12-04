import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { painelDeFechamento, pendenciasDeFechamento } from "@/lib/estoque-baixa";

export const GET = rota("OPERADOR", null, async ({ url }) => ({ painel: await painelDeFechamento(prisma, url.searchParams.get("dia")), pendencias: await pendenciasDeFechamento(prisma, 7) }));
