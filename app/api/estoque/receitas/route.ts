import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { receitaSchema } from "@/lib/estoque-validations";
import { criarReceita, listarReceitas } from "@/lib/estoque-producao";
import { veCustos } from "@/lib/estoque-permissoes";

export const GET = rota("OPERADOR", null, async ({ nivel }) => ({ receitas: await listarReceitas(prisma, veCustos(nivel)) }));
export const POST = rota("GESTOR", receitaSchema, async ({ data, userId }) => {
  const r = await transacao((tx) => criarReceita(tx, { userId, produtoId: data.produtoId, nome: data.nome, rendimento: data.rendimento, linhas: data.linhas }));
  return { id: r.id };
});
