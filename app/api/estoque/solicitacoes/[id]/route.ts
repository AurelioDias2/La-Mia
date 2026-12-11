import { NextResponse } from "next/server";
import { rota, transacao } from "@/lib/estoque-http";
import { solicitacaoAcaoSchema } from "@/lib/estoque-validations";
import { cancelarSolicitacao, resolverSolicitacao } from "@/lib/estoque-solicitacoes";
import { ehAdmin } from "@/lib/estoque-permissoes";

export const POST = rota("OPERADOR", solicitacaoAcaoSchema, async ({ params, data, userId, nivel }) => {
  if (data.acao === "cancelar") { await transacao((tx) => cancelarSolicitacao(tx, { id: params.id, userId })); return { ok: true }; }
  // Aprovar ou recusar: só a Administração (aprovar executa a exclusão/adição de verdade).
  if (!ehAdmin(nivel)) return NextResponse.json({ error: "SEM_PERMISSAO", message: "Só a Administração aprova ou recusa esses pedidos." }, { status: 403 });
  return transacao((tx) => resolverSolicitacao(tx, { id: params.id, userId, aprovar: data.aprovar, nota: data.nota, modo: data.modo }));
});
