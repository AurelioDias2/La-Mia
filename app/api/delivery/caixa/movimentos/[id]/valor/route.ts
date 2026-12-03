import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, soAdministracao, tratarErroDelivery } from "@/lib/delivery-http";
import { alterarValorSchema } from "@/lib/delivery-validations";
import { alterarValorMovimento } from "@/lib/delivery-caixa";
import { parseBRL } from "@/lib/money";

// Só a Administração corrige o valor de um lançamento do caixa (o original fica guardado).
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { session, level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (level !== "ADMIN") return soAdministracao();
  const { data, resposta } = await lerCorpo(req, alterarValorSchema);
  if (resposta) return resposta;
  const cents = parseBRL(data.value);
  if (cents === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor inválido." }, { status: 400 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => alterarValorMovimento(tx, { userId: session!.user.id, movementId: params.id, valueCents: cents, reason: data.reason ?? "" })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
