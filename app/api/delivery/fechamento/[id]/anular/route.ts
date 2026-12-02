import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { motivoSchema } from "@/lib/delivery-validations";
import { anularFechamento } from "@/lib/delivery-fechamento";

// Só a Administração anula um fechamento (fica guardado, com motivo).
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, motivoSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => anularFechamento(tx, { userId: session!.user.id, closingId: params.id, reason: data.reason })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
