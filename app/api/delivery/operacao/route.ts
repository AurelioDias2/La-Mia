import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { operacaoDeHoje } from "@/lib/delivery-operacao";

// "Operação de hoje": só a Administração.
export async function GET() {
  const { level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (level !== "ADMIN") return NextResponse.json({ error: "ACESSO_NAO_AUTORIZADO", message: "A operação de hoje é da Administração." }, { status: 403 });
  return NextResponse.json(await operacaoDeHoje(prisma));
}
