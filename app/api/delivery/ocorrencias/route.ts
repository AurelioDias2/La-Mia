import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { dataDoExpediente } from "@/lib/delivery-date";
import { resumoOcorrencias } from "@/lib/delivery-ocorrencias";

// Ocorrências do dia (pedido errado, retornos, taxas extras) com os totais.
export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json(null);
  const [reenvios, retornos, taxasExtras, resumo] = await Promise.all([
    prisma.wrongOrderIncident.findMany({ where: { shiftId: shift.id }, orderBy: { createdAt: "desc" }, include: { products: true } }),
    prisma.motoboyReturn.findMany({ where: { shiftId: shift.id }, orderBy: { createdAt: "desc" } }),
    prisma.extraFee.findMany({ where: { shiftId: shift.id }, orderBy: { createdAt: "desc" } }),
    resumoOcorrencias(prisma, shift.id),
  ]);
  return NextResponse.json({ shiftId: shift.id, reenvios, retornos, taxasExtras, resumo });
}
