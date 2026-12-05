import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { extratoSchema } from "@/lib/delivery-validations";
import { anexarExtratoMaquininha } from "@/lib/delivery-fechamento";
import { parseBRL } from "@/lib/money";

// Anexar o extrato da maquininha depois do fechamento (o motoboy mandou a foto pelo WhatsApp). A equipe só anexa quando o
// fechamento ainda não tem extrato; trocar um extrato que já existe é só da Administração.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error, level } = await requireDelivery();
  if (error) return naoAutorizado();
  if (level !== "ADMIN") {
    const f = await prisma.motoboyClosing.findUnique({ where: { id: params.id }, select: { cardReportEvidenceId: true } });
    if (f?.cardReportEvidenceId) return NextResponse.json({ error: "SO_ADMINISTRACAO", message: "Esse fechamento já tem extrato. Só a Administração troca." }, { status: 403 });
  }
  const { data, resposta } = await lerCorpo(req, extratoSchema);
  if (resposta) return resposta;
  const cents = parseBRL(data.cardTotal);
  if (cents === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor inválido." }, { status: 400 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => anexarExtratoMaquininha(tx, { userId: session!.user.id, closingId: params.id, cardTotalCents: cents, evidenceId: data.evidenceId })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
