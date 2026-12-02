import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { lerReenvioRapido } from "@/lib/delivery-ocorrencias";

export const maxDuration = 60;

// Leitura da foto em segundo plano (a tela dispara e não espera). Nunca atrapalha o registro: falhou = fica pra Administração ver.
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  try {
    const inc = await prisma.$transaction((tx) => lerReenvioRapido(tx, { incidentId: params.id }), { timeout: 55000 });
    return NextResponse.json({ ok: true, readStatus: inc.readStatus });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
