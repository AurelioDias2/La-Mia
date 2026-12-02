import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { fecharCaixaSchema } from "@/lib/delivery-validations";
import { fecharCaixa } from "@/lib/delivery-caixa";
import { dataDoExpediente } from "@/lib/delivery-date";
import { parseBRL } from "@/lib/money";

export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, fecharCaixaSchema);
  if (resposta) return resposta;
  const cents = parseBRL(data.counted);
  if (cents === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor contado inválido." }, { status: 400 });

  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Não há expediente aberto hoje." }, { status: 409 });
  try {
    const c = await prisma.$transaction((tx) =>
      fecharCaixa(tx, { userId: session!.user.id, shiftId: shift.id, countedCents: cents, evidenceId: data.evidenceId, divergenceReason: data.divergenceReason, notes: data.notes })
    );
    return NextResponse.json(c, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
