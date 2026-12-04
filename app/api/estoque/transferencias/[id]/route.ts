import { NextResponse } from "next/server";
import { rota, transacao } from "@/lib/estoque-http";
import { transferenciaAcaoSchema } from "@/lib/estoque-validations";
import { cancelarTransferencia, enviarTransferencia, receberTransferencia, recusarTransferencia } from "@/lib/estoque-transferencias";
import { podeGerir } from "@/lib/estoque-permissoes";

export const POST = rota("OPERADOR", transferenciaAcaoSchema, async ({ params, data, userId, nivel }) => {
  if (data.acao === "cancelar") { await transacao((tx) => cancelarTransferencia(tx, { id: params.id, userId, gestor: podeGerir(nivel) })); return { ok: true }; }
  if (data.acao === "receber") return transacao((tx) => receberTransferencia(tx, { id: params.id, userId, recebidos: data.recebidos, note: data.note }));
  // Aprovar/enviar e recusar: só o Gestor.
  if (!podeGerir(nivel)) return NextResponse.json({ error: "SEM_PERMISSAO", message: "Só o Gestor aprova ou recusa transferências." }, { status: 403 });
  if (data.acao === "recusar") { await transacao((tx) => recusarTransferencia(tx, { id: params.id, userId, motivo: data.motivo })); return { ok: true }; }
  await transacao((tx) => enviarTransferencia(tx, { id: params.id, userId, ajustes: data.ajustes }));
  return { ok: true };
});
