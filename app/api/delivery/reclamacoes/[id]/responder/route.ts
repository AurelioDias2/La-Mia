import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { respostaReclamacaoSchema } from "@/lib/delivery-validations";
import { responderReclamacao } from "@/lib/delivery-reclamacoes";

// Resposta do fim do dia: solucionado? cliente tranquilo ou chateado?
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, respostaReclamacaoSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => responderReclamacao(tx, { userId: session!.user.id, id: params.id, resolution: data.resolution, customerMood: data.customerMood, note: data.note })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
