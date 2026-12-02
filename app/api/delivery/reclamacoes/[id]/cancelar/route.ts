import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, soAdministracao, tratarErroDelivery } from "@/lib/delivery-http";
import { motivoSchema } from "@/lib/delivery-validations";
import { cancelarReclamacao } from "@/lib/delivery-reclamacoes";

// Nada é apagado: só a Administração cancela (a equipe usa “Pedir correção”).
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (level !== "ADMIN") return soAdministracao();
  const { data, resposta } = await lerCorpo(req, motivoSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => cancelarReclamacao(tx, { userId: session!.user.id, id: params.id, reason: data.reason })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
