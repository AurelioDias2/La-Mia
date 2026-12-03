import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { dadosDoInicio } from "@/lib/estoque-inicio";

export const GET = rota("OPERADOR", null, async () => dadosDoInicio(prisma));
