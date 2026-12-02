import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { ajusteSchema } from "@/lib/delivery-validations";
import { pedirAjusteReenvio } from "@/lib/delivery-ocorrencias";

// Administração pede ajuste num reenvio (a equipe vê a mensagem; nada é apagado).
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, ajusteSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => pedirAjusteReenvio(tx, { userId: session!.user.id, id: params.id, message: data.message })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
