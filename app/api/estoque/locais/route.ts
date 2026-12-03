import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { localSchema } from "@/lib/estoque-validations";
import { localPadrao, erro } from "@/lib/estoque-core";
import { logAudit } from "@/lib/audit";

export const GET = rota("OPERADOR", null, async () => { await localPadrao(prisma); return { locais: await prisma.stockLocation.findMany({ orderBy: { name: "asc" } }) }; });
export const POST = rota("GESTOR", localSchema, async ({ data, userId }) => {
  const igual = await prisma.stockLocation.findFirst({ where: { name: data.name, ...(data.id ? { id: { not: data.id } } : {}) } });
  if (igual) throw erro("LOCAL_REPETIDO", `Já existe um local chamado “${data.name}”.`);
  return transacao(async (tx) => {
    const l = data.id ? await tx.stockLocation.update({ where: { id: data.id }, data: { name: data.name, ...(data.active === undefined ? {} : { active: data.active }) } }) : await tx.stockLocation.create({ data: { name: data.name } });
    await logAudit(tx, { actorId: userId, action: "ESTOQUE_LOCAL_SALVO", targetType: "StockLocation", targetId: l.id, metadata: { nome: data.name } });
    return l;
  });
});
