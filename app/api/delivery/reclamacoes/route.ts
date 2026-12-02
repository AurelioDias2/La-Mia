import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { reclamacaoSchema } from "@/lib/delivery-validations";
import { reclamacoesDoExpediente, registrarReclamacao } from "@/lib/delivery-reclamacoes";
import { dataDoExpediente } from "@/lib/delivery-date";

// Reclamações de hoje (com a situação do dia).
export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json(null);
  return NextResponse.json({ shiftId: shift.id, status: shift.status, reclamacoes: await reclamacoesDoExpediente(prisma, shift.id, true) });
}

// Registrar reclamação (print da conversa obrigatório).
export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, reclamacaoSchema);
  if (resposta) return resposta;
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Abra o expediente de hoje primeiro." }, { status: 409 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => registrarReclamacao(tx, { userId: session!.user.id, shiftId: shift.id, type: data.type, description: data.description, customerName: data.customerName, orderNumber: data.orderNumber, evidenceId: data.evidenceId })), { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
