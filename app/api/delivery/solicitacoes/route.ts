import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { solicitacaoSchema } from "@/lib/delivery-validations";
import { parseBRL } from "@/lib/money";
import { criarSolicitacao, listarSolicitacoes } from "@/lib/delivery-solicitacoes";

// Administração vê todos os pedidos; os demais veem só os que fizeram.
export async function GET() {
  const { session, level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  return NextResponse.json(await listarSolicitacoes(prisma, level === "ADMIN" ? {} : { userId: session!.user.id }));
}

// Pedir correção: "coloquei uma coisa errada, posso pedir pra apagar?"
export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, solicitacaoSchema);
  if (resposta) return resposta;
  const pedido = data.requested?.trim() ? parseBRL(data.requested) : null;
  if (data.requested?.trim() && pedido === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor inválido." }, { status: 400 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => criarSolicitacao(tx, { userId: session!.user.id, kind: data.kind, targetId: data.targetId, message: data.message, summary: data.summary, requestedCents: pedido, requestedCount: data.requestedCount, evidenceId: data.evidenceId, extraReason: data.extraReason, orderRef: data.orderRef, newMotoboyId: data.newMotoboyId })), { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
