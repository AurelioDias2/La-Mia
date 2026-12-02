import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { registrarRetornoRota } from "@/lib/delivery-pedidos";

export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  try {
    return NextResponse.json(await prisma.$transaction((tx) => registrarRetornoRota(tx, { userId: session!.user.id, routeId: params.id })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
