import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { dataDoExpediente } from "@/lib/delivery-date";
import { fechamentoAtivo, saldoDoCaixa } from "@/lib/delivery-caixa";

// Situação do caixa de hoje: saldo esperado, lançamentos (inclusive estornados, que ficam visíveis) e fechamento.
export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();

  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json(null);

  const [saldo, movimentos, fechamento, motoboys] = await Promise.all([
    saldoDoCaixa(prisma, shift.id),
    prisma.cashMovement.findMany({ where: { shiftId: shift.id }, orderBy: { createdAt: "desc" } }),
    fechamentoAtivo(prisma, shift.id),
    prisma.motoboy.findMany({ select: { id: true, fullName: true, nickname: true } }),
  ]);
  return NextResponse.json({
    shiftId: shift.id,
    saldo,
    expectedOpeningCents: shift.expectedOpeningCents,
    openingDivergenceNote: shift.openingDivergenceNote,
    aberturaOriginalCents: shift.originalOpeningCashCents,
    aberturaMotivo: shift.openingChangeReason,
    movimentos,
    fechamento,
    motoboys,
  });
}
