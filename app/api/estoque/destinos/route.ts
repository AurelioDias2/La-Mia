import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { destinoSchema } from "@/lib/estoque-validations";
import { erro } from "@/lib/estoque-core";
import { logAudit } from "@/lib/audit";

// Lista os destinos de saída (Frente da loja, Cozinha…). Todos veem; o Gestor cadastra, renomeia e ativa/desativa.
export const GET = rota("OPERADOR", null, async () => ({ destinos: await prisma.stockDestination.findMany({ orderBy: { name: "asc" } }) }));
export const POST = rota("GESTOR", destinoSchema, async ({ data, userId }) => {
  const igual = await prisma.stockDestination.findFirst({ where: { name: { equals: data.name, mode: "insensitive" }, ...(data.id ? { id: { not: data.id } } : {}) } });
  if (igual) throw erro("DESTINO_REPETIDO", `Já existe um destino chamado “${igual.name}”.`);
  const d = data.id
    ? await prisma.stockDestination.update({ where: { id: data.id }, data: { name: data.name, ...(data.active === undefined ? {} : { active: data.active }) } })
    : await prisma.stockDestination.create({ data: { name: data.name } });
  await logAudit(prisma, { actorId: userId, action: "ESTOQUE_DESTINO_SALVO", targetType: "StockDestination", targetId: d.id, metadata: { nome: d.name, ativo: d.active } });
  return d;
});
