import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { encerrarExpediente } from "@/lib/delivery-fechamento";
import { dataDoExpediente } from "@/lib/delivery-date";

const schema = z.object({ note: z.string().optional().nullable(), confirmarPendencias: z.boolean().optional() });

// "Encerrar e enviar o dia": qualquer pessoa do Delivery pode (o caixa precisa estar fechado).
export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, schema);
  if (resposta) return resposta;
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Não há expediente aberto hoje." }, { status: 409 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => encerrarExpediente(tx, { userId: session!.user.id, shiftId: shift.id, note: data.note, confirmarPendencias: data.confirmarPendencias })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
