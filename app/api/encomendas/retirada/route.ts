import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigir, tratarErroEnc } from "@/lib/enc-api";
import { buscarParaRetirada } from "@/lib/enc-agenda";

export async function GET(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  try { return NextResponse.json({ itens: await buscarParaRetirada(prisma, new URL(req.url).searchParams.get("q") ?? "") }); } catch (e) { return tratarErroEnc(e); }
}
