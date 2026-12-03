import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { trocarMotoboySchema } from "@/lib/delivery-validations";
import { trocarMotoboyDaEntrega } from "@/lib/delivery-pedidos";

// Só a Administração passa a entrega pra outro motoboy (lançada no errado).
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, trocarMotoboySchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => trocarMotoboyDaEntrega(tx, { userId: session!.user.id, orderId: params.id, motoboyId: data.motoboyId, reason: data.reason })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
