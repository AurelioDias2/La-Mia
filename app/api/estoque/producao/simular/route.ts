import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { simularSchema } from "@/lib/estoque-validations";
import { simularProducao } from "@/lib/estoque-producao";

export const POST = rota("OPERADOR", simularSchema, async ({ data }) => simularProducao(prisma, { recipeId: data.recipeId, batches: data.batches, locationId: data.locationId }));
