import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { fechamentoMotoboySchema } from "@/lib/delivery-validations";
import { fecharMotoboy, resumoGeral } from "@/lib/delivery-fechamento";
import { dataDoExpediente } from "@/lib/delivery-date";
import { parseBRL } from "@/lib/money";

const centavos = (t: string | null | undefined) => (t && t.trim() ? parseBRL(t) : 0);

// Fechamento geral do expediente de hoje (quem fechou, quem falta, totais, caixa, pendências).
export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ expediente: null });
  try {
    return NextResponse.json({ expediente: await resumoGeral(prisma, shift.id) });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}

// Fechamento individual de um motoboy.
export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, fechamentoMotoboySchema);
  if (resposta) return resposta;

  const siteFees = centavos(data.siteFees), reported = parseBRL(data.reported), cash = centavos(data.cashHanded), card = centavos(data.cardTotal);
  if (siteFees === null || reported === null || cash === null || card === null) {
    return NextResponse.json({ error: "VALOR_INVALIDO", message: "Algum valor está inválido." }, { status: 400 });
  }
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });
  try {
    const f = await prisma.$transaction((tx) =>
      fecharMotoboy(tx, {
        userId: session!.user.id, shiftId: shift.id, motoboyId: data.motoboyId, siteCount: data.siteCount, siteFeesCents: siteFees,
        siteReportEvidenceId: data.siteReportEvidenceId, semEntregasSite: data.semEntregasSite, cardTotalCents: card, cardReportEvidenceId: data.cardReportEvidenceId, reportedCents: reported, divergenceReason: data.divergenceReason,
        cashHandedCents: cash, cashEvidenceId: data.cashEvidenceId, notes: data.notes,
      })
    );
    return NextResponse.json(f, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
