import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { pendenciaReceberSchema } from "@/lib/delivery-validations";
import { receberDinheiroPendencia } from "@/lib/delivery-pendencias";
import { dataDoExpediente } from "@/lib/delivery-date";
import { parseBRL } from "@/lib/money";

// O motoboy devolveu o dinheiro (todo ou em partes): entra no caixa de HOJE com a foto.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, pendenciaReceberSchema);
  if (resposta) return resposta;
  const cents = parseBRL(data.amount);
  if (cents === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor inválido." }, { status: 400 });
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro: o dinheiro entra no caixa de hoje." }, { status: 409 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => receberDinheiroPendencia(tx, { userId: session!.user.id, pendencyId: params.id, shiftId: shift.id, amountCents: cents, evidenceId: data.evidenceId })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
