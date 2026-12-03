import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { preverSchema } from "@/lib/estoque-validations";
import { preverSaldos } from "@/lib/estoque-core";

export const POST = rota("OPERADOR", preverSchema, async ({ data }) => ({ linhas: await preverSaldos(prisma, data.linhas) }));
