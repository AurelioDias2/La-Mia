import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { comandasDe, comandasDoDia } from "@/lib/enc-impressao-db";
import { dataDoExpediente } from "@/lib/delivery-date";
import { ehIso, isoDe } from "@/lib/enc-tempo";

// Lista as comandas de um dia (sem canceladas), por horário, com a situação de impressão de cada uma.
export async function GET(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const d = new URL(req.url).searchParams.get("data") ?? isoDe(dataDoExpediente());
  if (!ehIso(d)) return NextResponse.json({ error: "DATA_INVALIDA", message: "Data inválida." }, { status: 400 });
  try {
    const itens = await comandasDoDia(prisma, d);
    return NextResponse.json({ data: d, itens: itens.map(({ linhas, ...resto }) => resto) });
  } catch (e) { return tratarErroEnc(e); }
}

// Devolve o conteúdo das comandas (linhas + impressão do que ainda falta, se pedido) para o navegador enviar à impressora.
const schema = z.object({ ids: z.array(z.string()).min(1).max(100), soPendentes: z.boolean().optional() });
export async function POST(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    let itens = (await comandasDe(prisma, l.data.ids)).filter((c) => c.serviceStatus !== "CANCELADA");
    if (l.data.soPendentes) itens = itens.filter((c) => c.impressao.status !== "IMPRESSA");
    return NextResponse.json({ itens });
  } catch (e) { return tratarErroEnc(e); }
}
