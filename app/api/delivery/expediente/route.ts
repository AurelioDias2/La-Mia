import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { abrirExpedienteSchema } from "@/lib/delivery-validations";
import { abrirExpediente } from "@/lib/delivery-shift";
import { dataDoExpediente } from "@/lib/delivery-date";
import { parseBRL } from "@/lib/money";
import { fecharAgendaDoDia } from "@/lib/enc-dia";
import { encomendasAtivo } from "@/lib/modulos";

const motoboysDoExpediente = {
  include: { motoboy: { select: { id: true, fullName: true, nickname: true, modality: true } } },
};

// Expediente de hoje (ou null).
export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  const shift = await prisma.deliveryShift.findUnique({
    where: { businessDate: dataDoExpediente() },
    include: { motoboys: motoboysDoExpediente },
  });
  return NextResponse.json(shift);
}

export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();

  const parsed = abrirExpedienteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "DADOS_INVALIDOS", message: parsed.error.issues[0].message }, { status: 400 });
  }
  const cents = parseBRL(parsed.data.openingCash);
  if (cents === null) {
    return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor do caixa inválido." }, { status: 400 });
  }

  try {
    const businessDate = dataDoExpediente();
    const resultado = await prisma.$transaction(async (tx) => {
      const shift = await abrirExpediente(tx, {
        userId: session!.user.id,
        openedByName: parsed.data.openedByName,
        businessDate,
        openingCashCents: cents,
        evidenceId: parsed.data.evidenceId,
        motoboyIds: parsed.data.motoboyIds,
        notes: parsed.data.notes,
        divergenceNote: parsed.data.divergenceNote,
      });
      // Abrir o caixa fecha a agenda do próximo dia de retirada: a lista dessas encomendas vai para a Amanda e o Aurelio.
      const agenda = encomendasAtivo() ? await fecharAgendaDoDia(tx, { businessDate, userId: session!.user.id, atendente: parsed.data.openedByName, shiftId: shift.id }) : { dataIso: null };
      return { shift, agenda };
    });
    const shift = { ...resultado.shift, agendaFechada: resultado.agenda.dataIso };
    return NextResponse.json(shift, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
