import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { reabrirExpediente } from "@/lib/delivery-fechamento";

const schema = z.object({ shiftId: z.string().min(1), reason: z.string().default("") });

// Só a Administração reabre um dia encerrado.
export async function POST(req: Request) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, schema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => reabrirExpediente(tx, { userId: session!.user.id, shiftId: data.shiftId, reason: data.reason })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
