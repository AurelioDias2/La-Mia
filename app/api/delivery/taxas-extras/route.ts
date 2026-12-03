import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { dinheiroOpcional, lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { taxaExtraSchema } from "@/lib/delivery-validations";
import { registrarTaxaExtra } from "@/lib/delivery-ocorrencias";
import { dataDoExpediente } from "@/lib/delivery-date";

export async function POST(req: Request) {
  const { session, level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  // Adicional do motoboy só conta com a liberação da Administração; a equipe usa “Pedir adicional” (solicitação).
  if (level !== "ADMIN") return NextResponse.json({ error: "SO_ADMINISTRACAO", message: "Só a Administração libera taxa extra. Use “Pedir adicional” para enviar o pedido." }, { status: 403 });
  const { data, resposta } = await lerCorpo(req, taxaExtraSchema);
  if (resposta) return resposta;
  const pedido = dinheiroOpcional(data.requested, "Valor solicitado");
  const registrado = dinheiroOpcional(data.registered, "Valor registrado");
  if (!pedido.ok) return pedido.resposta;
  if (!registrado.ok) return registrado.resposta;
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });
  try {
    const f = await prisma.$transaction((tx) =>
      registrarTaxaExtra(tx, {
        userId: session!.user.id, shiftId: shift.id, motoboyId: data.motoboyId, orderRef: data.orderRef, reason: data.reason,
        description: data.description, requestedCents: pedido.v, registeredCents: registrado.v, evidenceId: data.evidenceId,
      })
    );
    return NextResponse.json(f, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
