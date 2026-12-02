import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { dataDoExpediente } from "@/lib/delivery-date";

// Visão do dia: por motoboy, rotas e pedidos (ativos e cancelados) e totais.
export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  const shift = await prisma.deliveryShift.findUnique({
    where: { businessDate: dataDoExpediente() },
    include: { motoboys: { include: { motoboy: { select: { id: true, fullName: true, nickname: true } } } } },
  });
  if (!shift) return NextResponse.json(null);

  const [rotas, pedidos] = await Promise.all([
    prisma.deliveryRoute.findMany({ where: { shiftId: shift.id }, orderBy: { departedAt: "asc" } }),
    prisma.deliveryOrder.findMany({ where: { shiftId: shift.id }, orderBy: { createdAt: "asc" }, include: { neighborhood: { select: { name: true } } } }),
  ]);
  const ativos = pedidos.filter((p) => p.status === "ATIVO");
  return NextResponse.json({
    shiftId: shift.id,
    motoboys: shift.motoboys.map((x) => x.motoboy),
    rotas,
    pedidos,
    resumo: {
      ifood: ativos.filter((p) => p.source === "IFOOD").length,
      manuais: ativos.filter((p) => p.source === "MANUAL").length,
      pendentes: ativos.filter((p) => p.reviewStatus === "PENDENTE").length,
      totalInternoCents: ativos.reduce((a, p) => a + (p.internalFeeCents ?? 0), 0),
    },
  });
}
