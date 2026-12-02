import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { pendenciaBaixaSchema } from "@/lib/delivery-validations";
import { baixarPendencia } from "@/lib/delivery-pendencias";

// Só a Administração dá baixa por outro caminho (descontar do pagamento, perdoar...), com motivo.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, pendenciaBaixaSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => baixarPendencia(tx, { userId: session!.user.id, pendencyId: params.id, reason: data.reason })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
