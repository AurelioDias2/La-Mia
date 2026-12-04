import { NextResponse } from "next/server";
import { rota, transacao } from "@/lib/estoque-http";
import { contagemAcaoSchema } from "@/lib/estoque-validations";
import { aplicarContagem, cancelarContagem, encerrarContagem, contarItem, pedirRecontagem, revisarContagem } from "@/lib/estoque-inventario";
import { podeGerir } from "@/lib/estoque-permissoes";

export const GET = rota("OPERADOR", null, async ({ params, nivel }) => transacao((tx) => revisarContagem(tx, params.id, { gestor: podeGerir(nivel) })));
export const POST = rota("OPERADOR", contagemAcaoSchema, async ({ params, data, userId, nivel }) => {
  if (data.acao === "contar") { await transacao((tx) => contarItem(tx, { countId: params.id, itemId: data.itemId, quantity: data.quantity, userId, gestor: podeGerir(nivel) })); return { ok: true }; }
  // Aprovar ajuste e cancelar a contagem: Gestor.
  if (!podeGerir(nivel)) return NextResponse.json({ error: "SEM_PERMISSAO", message: "Só o Gestor aprova os ajustes da contagem." }, { status: 403 });
  if (data.acao === "recontar") return transacao((tx) => pedirRecontagem(tx, { countId: params.id, userId, itemIds: data.itemIds }));
  if (data.acao === "cancelar") { await transacao((tx) => cancelarContagem(tx, { countId: params.id, userId })); return { ok: true }; }
  if (data.acao === "encerrar") { await transacao((tx) => encerrarContagem(tx, { countId: params.id, userId })); return { ok: true }; }
  return transacao((tx) => aplicarContagem(tx, { countId: params.id, userId, aprovar: data.aprovar, encerrar: data.encerrar }));
});
