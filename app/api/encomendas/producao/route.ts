import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigir, tratarErroEnc } from "@/lib/enc-api";
import { producaoDoDia } from "@/lib/enc-agenda";
import { dataDoExpediente } from "@/lib/delivery-date";
import { ehIso, isoDe } from "@/lib/enc-tempo";

export async function GET(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const d = new URL(req.url).searchParams.get("data") ?? isoDe(dataDoExpediente());
  if (!ehIso(d)) return NextResponse.json({ error: "DATA_INVALIDA", message: "Data inválida." }, { status: 400 });
  try { return NextResponse.json(await producaoDoDia(prisma, d)); } catch (e) { return tratarErroEnc(e); }
}
