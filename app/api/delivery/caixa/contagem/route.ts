import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, soAdministracao, tratarErroDelivery } from "@/lib/delivery-http";
import { alterarValorSchema } from "@/lib/delivery-validations";
import { alterarContagemFechamento } from "@/lib/delivery-caixa";
import { dataDoExpediente } from "@/lib/delivery-date";
import { parseBRL } from "@/lib/money";

// Só a Administração corrige (contagem) do caixa de hoje; o valor original fica guardado.
export async function POST(req: Request) {
  const { session, level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (level !== "ADMIN") return soAdministracao();
  const { data, resposta } = await lerCorpo(req, alterarValorSchema);
  if (resposta) return resposta;
  const cents = parseBRL(data.value);
  if (cents === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor inválido." }, { status: 400 });
  const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dataDoExpediente() } });
  if (!shift) return NextResponse.json({ error: "SEM_EXPEDIENTE", message: "Não há expediente aberto hoje." }, { status: 409 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => alterarContagemFechamento(tx, { userId: session!.user.id, shiftId: shift.id, valueCents: cents, reason: data.reason ?? "" })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
