import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { entregarSchema } from "@/lib/delivery-validations";
import { transferirMaquininha } from "@/lib/delivery-maquininhas";
import { dataDoExpediente } from "@/lib/delivery-date";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, entregarSchema);
  if (resposta) return resposta;
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });
  try {
    const r = await prisma.$transaction((tx) => transferirMaquininha(tx, { userId: session!.user.id, machineId: params.id, motoboyId: data.motoboyId, shiftId: shift.id }));
    return NextResponse.json(r, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
