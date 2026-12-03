import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { pedidoSchema } from "@/lib/estoque-validations";
import { criarPedido, listarAlertas, listarPedidos, sugerirCompras } from "@/lib/estoque-compras";
import { podeGerir, veCustos } from "@/lib/estoque-permissoes";

// Fila de reposição (alertas + compra sugerida agrupada por fornecedor) é do Gestor; todos veem os pedidos pra receber a mercadoria.
export const GET = rota("OPERADOR", null, async ({ nivel }) => {
  const gestor = podeGerir(nivel);
  return {
    pedidos: await listarPedidos(prisma, undefined, veCustos(nivel)),
    alertas: gestor ? await listarAlertas(prisma) : [],
    sugestoes: gestor ? await sugerirCompras(prisma, veCustos(nivel)) : [],
  };
});
export const POST = rota("GESTOR", pedidoSchema, async ({ data, userId }) => {
  const o = await transacao((tx) => criarPedido(tx, { userId, supplierId: data.supplierId, expectedAt: data.expectedAt, notes: data.notes, linhas: data.linhas }));
  return { id: o.id, numero: o.number };
});
