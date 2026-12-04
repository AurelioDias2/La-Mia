import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { configSchema } from "@/lib/estoque-validations";
import { lerConfig, salvarConfig } from "@/lib/estoque-config";

export const GET = rota("OPERADOR", null, async () => lerConfig(prisma));
export const PUT = rota("ADMIN", configSchema, async ({ data, userId }) => transacao((tx) => salvarConfig(tx, userId, data)));
