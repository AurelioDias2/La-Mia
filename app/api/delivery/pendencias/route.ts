import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery, dinheiroOpcional } from "@/lib/delivery-http";
import { pendenciaSchema } from "@/lib/delivery-validations";
import { criarPendencia, listarPendencias } from "@/lib/delivery-pendencias";
import { dataDoExpediente } from "@/lib/delivery-date";

export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  return NextResponse.json(await listarPendencias(prisma));
}

// Deixa em aberto pro motoboy (saiu com dinheiro, com a maquininha, falta uma comanda ou não prestou conta).
export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, pendenciaSchema);
  if (resposta) return resposta;
  const valor = dinheiroOpcional(data.amount, "Valor");
  if (!valor.ok) return valor.resposta;
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });
  try {
    const row = await prisma.$transaction((tx) => criarPendencia(tx, { userId: session!.user.id, shiftId: shift.id, motoboyId: data.motoboyId, kind: data.kind, amountCents: valor.v, orderRef: data.orderRef, note: data.note }));
    return NextResponse.json(row, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
