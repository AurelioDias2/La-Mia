import { NextResponse } from "next/server";
import { rota, transacao } from "@/lib/estoque-http";
import { pedidoAcaoSchema } from "@/lib/estoque-validations";
import { cancelarPedido, enviarPedido, receberPedido } from "@/lib/estoque-compras";
import { podeGerir } from "@/lib/estoque-permissoes";

const dia = (t?: string | null) => (t ? new Date(`${t}T00:00:00.000Z`) : null);
export const POST = rota("OPERADOR", pedidoAcaoSchema, async ({ params, data, userId, nivel }) => {
  if (data.acao !== "receber" && !podeGerir(nivel)) return NextResponse.json({ error: "SEM_PERMISSAO", message: "Só o Gestor envia ou cancela pedidos." }, { status: 403 });
  if (data.acao === "enviar") return { texto: await transacao((tx) => enviarPedido(tx, { userId, orderId: params.id })) };
  if (data.acao === "cancelar") { await transacao((tx) => cancelarPedido(tx, { userId, orderId: params.id })); return { ok: true }; }
  if (!podeGerir(nivel) && data.linhas.some((l) => l.costCents !== null)) return NextResponse.json({ error: "SO_GESTOR", message: "Só o Gestor informa custo." }, { status: 403 });
  const status = await transacao((tx) => receberPedido(tx, { userId, orderId: params.id, chave: data.chave, locationId: data.locationId, linhas: data.linhas.map((l) => ({ lineId: l.lineId, quantity: l.quantity, pacotes: l.pacotes, costCents: l.costCents, lotCode: l.lotCode, expiresAt: dia(l.expiresAt) })) }));
  return { status };
});
