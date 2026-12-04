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
    if (data.parentId) {
      if (data.parentId === data.id) throw erro("LOCAL_CICLO", "Um local não pode estar dentro dele mesmo.");
      // sobe a cadeia do pai: se passar pelo próprio local, seria um laço (A dentro de B dentro de A)
      for (let atual: string | null = data.parentId, n = 0; atual && n < 20; n++) {
        if (atual === data.id) throw erro("LOCAL_CICLO", "Esse local ficaria dentro de um local que está dentro dele.");
        atual = (await tx.stockLocation.findUnique({ where: { id: atual }, select: { parentId: true } }))?.parentId ?? null;
      }
    }
    const extra = { ...(data.parentId !== undefined ? { parentId: data.parentId } : {}), ...(data.isSector !== undefined ? { isSector: data.isSector } : {}) };
    const l = data.id ? await tx.stockLocation.update({ where: { id: data.id }, data: { name: data.name, ...(data.active === undefined ? {} : { active: data.active }), ...extra } }) : await tx.stockLocation.create({ data: { name: data.name, ...extra } });
    await logAudit(tx, { actorId: userId, action: "ESTOQUE_LOCAL_SALVO", targetType: "StockLocation", targetId: l.id, metadata: { nome: data.name } });
    return l;
  });
});
