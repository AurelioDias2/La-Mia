import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { notaAcaoSchema, notaEdicaoSchema } from "@/lib/estoque-validations";
import { atualizarNota, cancelarNota, efetivarNota, obterNota } from "@/lib/estoque-notas";
import { podeGerir, veCustos } from "@/lib/estoque-permissoes";

export const GET = rota("OPERADOR", null, async ({ params, nivel }) => obterNota(prisma, params.id, veCustos(nivel)));
export const PATCH = rota("OPERADOR", notaEdicaoSchema, async ({ params, data, userId, nivel }) =>
  transacao((tx) => atualizarNota(tx, { id: params.id, userId, gestor: podeGerir(nivel), cabecalho: data.cabecalho, linhas: data.linhas as never })));
export const POST = rota("OPERADOR", notaAcaoSchema, async ({ params, data, userId, nivel }) => {
  if (data.acao === "efetivar") return transacao((tx) => efetivarNota(tx, { id: params.id, userId }));
  await transacao((tx) => cancelarNota(tx, { id: params.id, userId, motivo: data.motivo, gestor: podeGerir(nivel) }));
});
