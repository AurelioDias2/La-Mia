import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { motivoSchema } from "@/lib/delivery-validations";
import { reabrirCaixa } from "@/lib/delivery-caixa";
import { dataDoExpediente } from "@/lib/delivery-date";

// Só a Administração reabre um caixa já fechado.
export async function POST(req: Request) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, motivoSchema);
  if (resposta) return resposta;
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Não há expediente hoje." }, { status: 409 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => reabrirCaixa(tx, { userId: session!.user.id, shiftId: shift.id, reason: data.reason })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
