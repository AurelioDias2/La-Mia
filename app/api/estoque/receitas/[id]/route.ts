import { rota, transacao } from "@/lib/estoque-http";
import { receitaEdicaoSchema } from "@/lib/estoque-validations";
import { editarReceita } from "@/lib/estoque-producao";

// Cada edição cria uma VERSÃO nova da receita (as ordens antigas continuam na versão em que foram feitas).
export const PUT = rota("GESTOR", receitaEdicaoSchema, async ({ params, data, userId }) => transacao((tx) => editarReceita(tx, { userId, recipeId: params.id, nome: data.nome, rendimento: data.rendimento, linhas: data.linhas, ativa: data.ativa })));
