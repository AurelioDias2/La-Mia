import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigirAdm, lerCorpo, tratarErro } from "@/lib/folgas-api";
import { marcarFolga } from "@/lib/folgas5x2-db";

const schema = z.object({ staffId: z.string().min(1), dia: z.string(), folga: z.boolean() });
export async function POST(req: Request) {
  const g = await exigirAdm();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    await prisma.$transaction((tx) => marcarFolga(tx, { userId: g.userId, ...l.data }));
    return NextResponse.json({ ok: true });
  } catch (e) { return tratarErro(e); }
}
