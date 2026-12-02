import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { listarDias } from "@/lib/delivery-fechamento";

// Últimos dias com status, caixa e pendências. Administração e Responsável.
export async function GET() {
  const { level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (level !== "ADMIN" && level !== "RESPONSAVEL") {
    return NextResponse.json({ error: "ACESSO_NAO_AUTORIZADO", message: "Os dias enviados são da Administração e do responsável pelo setor." }, { status: 403 });
  }
  return NextResponse.json(await listarDias(prisma));
}
