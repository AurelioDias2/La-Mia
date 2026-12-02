import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { aprovarSchema } from "@/lib/delivery-validations";
import { aprovarTaxaExtra } from "@/lib/delivery-ocorrencias";

// Conferência: só a Administração.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, aprovarSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => aprovarTaxaExtra(tx, { userId: session!.user.id, id: params.id, note: data.note })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
