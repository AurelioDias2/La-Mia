import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { dinheiroOpcional, lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { retornoSchema } from "@/lib/delivery-validations";
import { registrarRetorno } from "@/lib/delivery-ocorrencias";
import { dataDoExpediente } from "@/lib/delivery-date";

export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, retornoSchema);
  if (resposta) return resposta;
  const valor = dinheiroOpcional(data.amount, "Valor adicional");
  if (!valor.ok) return valor.resposta;
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });
  try {
    const r = await prisma.$transaction((tx) =>
      registrarRetorno(tx, {
        userId: session!.user.id, shiftId: shift.id, motoboyId: data.motoboyId, orderNumber: data.orderNumber, origin: data.origin || null,
        neighborhoodRaw: data.neighborhoodRaw, reason: data.reason, description: data.description, amountCents: valor.v,
        involvedName: data.involvedName, incidentId: data.incidentId || null, evidenceId: data.evidenceId,
      })
    );
    return NextResponse.json(r, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
