import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { cronogramaDoDia, registrarCopiaCronograma } from "@/lib/enc-agenda";
import { dataDoExpediente } from "@/lib/delivery-date";
import { ehIso, isoDe } from "@/lib/enc-tempo";

export async function GET(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const d = new URL(req.url).searchParams.get("data") ?? isoDe(dataDoExpediente());
  if (!ehIso(d)) return NextResponse.json({ error: "DATA_INVALIDA", message: "Data inválida." }, { status: 400 });
  try { return NextResponse.json(await cronogramaDoDia(prisma, d)); } catch (e) { return tratarErroEnc(e); }
}

// Registra a cópia/compartilhamento (versão, data e usuário). Copiar NÃO significa que foi enviado.
export async function POST(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, z.object({ data: z.string() }));
  if (l.resposta) return l.resposta;
  if (!ehIso(l.data.data)) return NextResponse.json({ error: "DATA_INVALIDA", message: "Data inválida." }, { status: 400 });
  try { return NextResponse.json(await prisma.$transaction((tx) => registrarCopiaCronograma(tx, l.data.data, g.userId))); } catch (e) { return tratarErroEnc(e); }
}
