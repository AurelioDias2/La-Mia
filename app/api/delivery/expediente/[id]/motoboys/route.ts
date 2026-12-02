import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { adicionarMotoboyAoExpediente } from "@/lib/delivery-shift";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();

  const parsed = z.object({ motoboyId: z.string().min(1) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "DADOS_INVALIDOS", message: "Escolha o motoboy." }, { status: 400 });

  try {
    const v = await prisma.$transaction((tx) =>
      adicionarMotoboyAoExpediente(tx, { userId: session!.user.id, shiftId: params.id, motoboyId: parsed.data.motoboyId })
    );
    return NextResponse.json(v, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
