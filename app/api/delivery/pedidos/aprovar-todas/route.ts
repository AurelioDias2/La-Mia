import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { aprovarTodosPedidos } from "@/lib/delivery-pedidos";
import { dataDoExpediente } from "@/lib/delivery-date";

// Só a Administração: aprova de uma vez todas as entregas de hoje que esperam conferência.
export async function POST() {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Não há expediente de hoje." }, { status: 409 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => aprovarTodosPedidos(tx, { userId: session!.user.id, shiftId: shift.id })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
