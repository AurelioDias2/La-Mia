import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { etiquetaSchema } from "@/lib/estoque-validations";
import { dadosDaEtiqueta } from "@/lib/estoque-lotes";

export const POST = rota("OPERADOR", etiquetaSchema, async ({ data }) => dadosDaEtiqueta(prisma, data));
