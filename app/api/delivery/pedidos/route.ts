import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { pedidoSchema } from "@/lib/delivery-validations";
import { registrarPedido } from "@/lib/delivery-pedidos";
import { dataDoExpediente } from "@/lib/delivery-date";
import { parseBRL } from "@/lib/money";

export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, pedidoSchema);
  if (resposta) return resposta;

  const dinheiro = (t: string | null | undefined, nome: string) => {
    if (!t?.trim()) return { ok: true as const, v: null };
    const v = parseBRL(t);
    return v === null ? { ok: false as const, msg: `${nome} inválida.` } : { ok: true as const, v };
  };
  const ifood = dinheiro(data.ifoodFee, "Taxa do iFood");
  const digitada = dinheiro(data.typedFee, "Taxa/valor da entrega");
  if (!ifood.ok) return NextResponse.json({ error: "VALOR_INVALIDO", message: ifood.msg }, { status: 400 });
  if (!digitada.ok) return NextResponse.json({ error: "VALOR_INVALIDO", message: digitada.msg }, { status: 400 });

  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });

  try {
    const p = await prisma.$transaction((tx) =>
      registrarPedido(tx, {
        userId: session!.user.id, shiftId: shift.id, motoboyId: data.motoboyId, routeId: data.routeId, source: data.source,
        evidenceId: data.evidenceId, orderNumber: data.orderNumber, customerName: data.customerName, address: data.address,
        dateTime: data.dateTime, neighborhoodId: data.neighborhoodId, neighborhoodRaw: data.neighborhoodRaw,
        ifoodFeeCents: ifood.v, typedFeeCents: digitada.v, manualReason: data.manualReason,
        alreadyInOwnSite: data.alreadyInOwnSite, notes: data.notes,
      })
    );
    return NextResponse.json(p, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
