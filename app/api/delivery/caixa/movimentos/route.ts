import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { movimentoSchema } from "@/lib/delivery-validations";
import { registrarMovimento } from "@/lib/delivery-caixa";
import { dataDoExpediente } from "@/lib/delivery-date";
import { parseBRL } from "@/lib/money";

export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();

  const { data, resposta } = await lerCorpo(req, movimentoSchema);
  if (resposta) return resposta;
  const cents = parseBRL(data.amount);
  if (cents === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor inválido." }, { status: 400 });

  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });

  try {
    const m = await prisma.$transaction((tx) =>
      registrarMovimento(tx, {
        userId: session!.user.id, shiftId: shift.id, kind: data.kind, category: data.category, amountCents: cents,
        party: data.party, reason: data.reason, motoboyId: data.motoboyId, orderRef: data.orderRef, evidenceId: data.evidenceId,
      })
    );
    return NextResponse.json(m, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
