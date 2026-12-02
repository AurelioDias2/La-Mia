import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { lerRelatorioSiteDoFechamento } from "@/lib/delivery-leitura-relatorio";

// Lê a foto do relatório do site do fechamento (IA, no servidor) e guarda junto da foto. Nunca dá erro: se falhar, a foto continua valendo.
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  try {
    return NextResponse.json(await lerRelatorioSiteDoFechamento(prisma, params.id));
  } catch {
    return NextResponse.json({ lidos: 0 });
  }
}
