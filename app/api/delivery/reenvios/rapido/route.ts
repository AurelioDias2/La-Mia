import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { reenvioRapidoSchema } from "@/lib/delivery-validations";
import { registrarReenvioRapido } from "@/lib/delivery-ocorrencias";
import { dataDoExpediente } from "@/lib/delivery-date";
import { parseBRL } from "@/lib/money";

// Reenvio rápido: foto + quantos cookies + quem errou + motoboy + taxa. A leitura da foto vem depois (/reenvios/[id]/ler).
export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, reenvioRapidoSchema);
  if (resposta) return resposta;
  const taxa = parseBRL(data.reentregaFee);
  if (taxa === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Taxa de entrega inválida." }, { status: 400 });
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });
  try {
    const inc = await prisma.$transaction((tx) =>
      registrarReenvioRapido(tx, {
        userId: session!.user.id, shiftId: shift.id, evidenceId: data.evidenceId, motoboyId: data.motoboyId, qtyWrong: data.qtyWrong, reentregaFeeCents: taxa,
        originalOrderId: data.originalOrderId, origin: data.origin, originalOrderNumber: data.originalOrderNumber, customerName: data.customerName,
        involvedName: data.involvedName, sector: data.sector,
      })
    );
    const m = await prisma.motoboy.findUnique({ where: { id: inc.motoboyId }, select: { fullName: true, nickname: true } });
    return NextResponse.json({ id: inc.id, motoboy: m?.nickname || m?.fullName || "", registradoEm: inc.createdAt }, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
