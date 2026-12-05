import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigir, tratarErroEnc } from "@/lib/enc-api";
import { pendenciasEncomendas } from "@/lib/enc-agenda";

export async function GET() {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  try { return NextResponse.json({ itens: await pendenciasEncomendas(prisma) }); } catch (e) { return tratarErroEnc(e); }
}
