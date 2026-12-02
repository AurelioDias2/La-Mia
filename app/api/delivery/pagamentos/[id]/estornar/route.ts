import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { motivoSchema } from "@/lib/delivery-validations";
import { estornarPagamento } from "@/lib/delivery-pagamentos";

// Só a Administração estorna um pagamento (fica guardado, com motivo).
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, motivoSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => estornarPagamento(tx, { userId: session!.user.id, paymentId: params.id, reason: data.reason })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
