import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { extratoSchema } from "@/lib/delivery-validations";
import { anexarExtratoMaquininha } from "@/lib/delivery-fechamento";
import { parseBRL } from "@/lib/money";

// Só a Administração anexa o extrato da maquininha depois do fechamento (o motoboy mandou a foto pelo WhatsApp).
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, extratoSchema);
  if (resposta) return resposta;
  const cents = parseBRL(data.cardTotal);
  if (cents === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor inválido." }, { status: 400 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => anexarExtratoMaquininha(tx, { userId: session!.user.id, closingId: params.id, cardTotalCents: cents, evidenceId: data.evidenceId })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
