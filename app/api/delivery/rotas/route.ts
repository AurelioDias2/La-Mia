import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { novaRotaSchema } from "@/lib/delivery-validations";
import { criarRota } from "@/lib/delivery-pedidos";
import { dataDoExpediente } from "@/lib/delivery-date";

export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, novaRotaSchema);
  if (resposta) return resposta;
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => criarRota(tx, { userId: session!.user.id, shiftId: shift.id, motoboyId: data.motoboyId })), { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
