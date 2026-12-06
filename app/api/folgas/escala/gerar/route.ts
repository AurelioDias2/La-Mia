import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigirAdm, lerCorpo, tratarErro } from "@/lib/folgas-api";
import { gerarEscala } from "@/lib/folgas5x2-db";

const schema = z.object({ dia: z.string(), semanas: z.number().int().min(1).max(8).optional(), manterAjustes: z.boolean().optional() });
export async function POST(req: Request) {
  const g = await exigirAdm();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => gerarEscala(tx, { userId: g.userId, ...l.data }), { timeout: 30000 }));
  } catch (e) { return tratarErro(e); }
}
