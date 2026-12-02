import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { pendenciaResolverSchema } from "@/lib/delivery-validations";
import { resolverPendencia } from "@/lib/delivery-pendencias";

// Maquininha devolvida, comanda entregue ou contas prestadas.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, pendenciaResolverSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => resolverPendencia(tx, { userId: session!.user.id, pendencyId: params.id, note: data.note })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
