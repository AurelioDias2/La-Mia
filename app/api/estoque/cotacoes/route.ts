import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { cotacaoSchema } from "@/lib/estoque-validations";
import { criarCotacao, criarCotacaoDaSugestao, listarCotacoes } from "@/lib/estoque-cotacoes";

// Cotação tem preços de fornecedor: só Gestor e Administração.
export const GET = rota("GESTOR", null, async () => ({ cotacoes: await listarCotacoes(prisma) }));
export const POST = rota("GESTOR", cotacaoSchema, async ({ data, userId }) => {
  const q = await transacao((tx) => criarCotacao(tx, { userId, title: data.title, note: data.note, itens: data.itens }));
  return { id: q.id, numero: q.number };
});
// PUT: abre a cotação já com os itens que o sistema sugere comprar.
export const PUT = rota("GESTOR", null, async ({ userId }) => {
  const q = await transacao((tx) => criarCotacaoDaSugestao(tx, { userId }));
  return { id: q.id, numero: q.number };
});
