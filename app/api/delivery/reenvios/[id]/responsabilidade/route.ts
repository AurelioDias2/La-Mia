import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { responsabilidadeSchema } from "@/lib/delivery-validations";
import { definirResponsabilidade } from "@/lib/delivery-ocorrencias";

// Só a Administração confirma ou descarta a responsabilidade (antes é "em apuração").
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, responsabilidadeSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => definirResponsabilidade(tx, { userId: session!.user.id, id: params.id, status: data.status })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
