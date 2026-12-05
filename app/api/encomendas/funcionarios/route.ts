import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigir } from "@/lib/enc-api";
import { funcionariosDoAtendimento } from "@/lib/enc-pedidos";

export async function GET() {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  return NextResponse.json({ itens: await funcionariosDoAtendimento(prisma), eu: g.userId });
}
