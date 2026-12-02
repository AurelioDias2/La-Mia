import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { alterarValorSchema } from "@/lib/delivery-validations";
import { alterarValorEntrega } from "@/lib/delivery-pedidos";
import { parseBRL } from "@/lib/money";

// Só a Administração muda o valor da entrega (a equipe pede em "Pedir correção").
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, alterarValorSchema);
  if (resposta) return resposta;
  const cents = parseBRL(data.value);
  if (cents === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor inválido." }, { status: 400 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => alterarValorEntrega(tx, { userId: session!.user.id, orderId: params.id, valueCents: cents, reason: data.reason })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
