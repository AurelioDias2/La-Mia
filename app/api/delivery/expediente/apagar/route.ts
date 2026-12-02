import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { apagarExpedienteDeTeste, previaApagarExpediente } from "@/lib/delivery-fechamento";

const schema = z.object({ shiftId: z.string().min(1), confirmacao: z.string().default("") });

// Prévia do que seria apagado (só contagem). SÓ a Administração.
export async function GET(req: Request) {
  const { error } = await requireDirector();
  if (error) return naoAutorizado();
  const shiftId = new URL(req.url).searchParams.get("shiftId") ?? "";
  try {
    return NextResponse.json(await previaApagarExpediente(prisma, shiftId));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}

// SÓ a Administração: apaga um dia de teste inteiro (exige digitar APAGAR).
export async function POST(req: Request) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, schema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => apagarExpedienteDeTeste(tx, { userId: session!.user.id, shiftId: data.shiftId, confirmacao: data.confirmacao }), { timeout: 30000 }));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
