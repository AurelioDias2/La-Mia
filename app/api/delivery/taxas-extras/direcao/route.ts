import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { dinheiroOpcional, lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { extraDirecaoSchema } from "@/lib/delivery-validations";
import { acrescentarExtraDirecao } from "@/lib/delivery-ocorrencias";
import { dataDoExpediente } from "@/lib/delivery-date";

// A Direção acrescenta um valor extra pro motoboy direto (ex.: entrega do site com valor divergente). Sem pedido, sem conferência.
export async function POST(req: Request) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, extraDirecaoSchema);
  if (resposta) return resposta;
  const valor = dinheiroOpcional(data.amount, "Valor");
  if (!valor.ok) return valor.resposta;
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });
  try {
    const f = await prisma.$transaction((tx) =>
      acrescentarExtraDirecao(tx, { adminId: session!.user.id, shiftId: shift.id, motoboyId: data.motoboyId, reason: data.reason, cents: valor.v as number, description: data.description, orderRef: data.orderRef, evidenceId: data.evidenceId })
    );
    return NextResponse.json(f, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
