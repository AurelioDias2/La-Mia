import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, soAdministracao, tratarErroDelivery } from "@/lib/delivery-http";
import { motivoSchema } from "@/lib/delivery-validations";
import { estornarMovimento } from "@/lib/delivery-caixa";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (level !== "ADMIN") return soAdministracao();
  const { data, resposta } = await lerCorpo(req, motivoSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => estornarMovimento(tx, { userId: session!.user.id, movementId: params.id, reason: data.reason })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
