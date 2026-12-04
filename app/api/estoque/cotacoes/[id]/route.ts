import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { cotacaoAcaoSchema } from "@/lib/estoque-validations";
import { cancelarCotacao, escolherFornecedor, gerarPedidos, obterCotacao, registrarOferta, removerOferta } from "@/lib/estoque-cotacoes";

export const GET = rota("GESTOR", null, async ({ params }) => obterCotacao(prisma, params.id));
export const POST = rota("GESTOR", cotacaoAcaoSchema, async ({ params, data, userId }) => {
  if (data.acao === "oferta") await transacao((tx) => registrarOferta(tx, { quoteId: params.id, userId, itemId: data.itemId, supplierId: data.supplierId, precoCents: data.preco, leadTimeDays: data.leadTimeDays, note: data.note }));
  else if (data.acao === "remover-oferta") await transacao((tx) => removerOferta(tx, { quoteId: params.id, itemId: data.itemId, supplierId: data.supplierId }));
  else if (data.acao === "escolher") await transacao((tx) => escolherFornecedor(tx, { quoteId: params.id, itemId: data.itemId, supplierId: data.supplierId }));
  else if (data.acao === "cancelar") await transacao((tx) => cancelarCotacao(tx, { id: params.id, userId }));
  else return transacao((tx) => gerarPedidos(tx, { id: params.id, userId }));
  return { ok: true };
});
