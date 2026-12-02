import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { devolverMaquininha } from "@/lib/delivery-maquininhas";

export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  try {
    return NextResponse.json(await prisma.$transaction((tx) => devolverMaquininha(tx, { userId: session!.user.id, machineId: params.id })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
