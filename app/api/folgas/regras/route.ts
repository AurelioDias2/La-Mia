import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigirAdm, lerCorpo, tratarErro } from "@/lib/folgas-api";
import { lerRegras, lerSetores, novoSetor, salvarRegras } from "@/lib/folgas5x2-db";

export const dynamic = "force-dynamic";
export async function GET() {
  const g = await exigirAdm();
  if ("resposta" in g) return g.resposta;
  return NextResponse.json({ regras: await lerRegras(prisma), setores: await lerSetores(prisma) });
}

const schema = z.object({
  regras: z.object({ maxSeguidos: z.number().int().min(2).max(14).optional(), folgasJuntas: z.boolean().optional(), domingosMes: z.number().int().min(0).max(5).optional() }).optional(),
  setores: z.array(z.object({ key: z.string(), minimo: z.number().int().min(0).max(100).optional(), fechaDia: z.number().int().min(0).max(6).nullable().optional(), rotulo: z.string().optional() })).optional(),
});
export async function PUT(req: Request) {
  const g = await exigirAdm();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try { return NextResponse.json(await prisma.$transaction((tx) => salvarRegras(tx, { userId: g.userId, ...l.data }))); } catch (e) { return tratarErro(e); }
}

export async function POST(req: Request) {
  const g = await exigirAdm();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, z.object({ rotulo: z.string().min(2) }));
  if (l.resposta) return l.resposta;
  try { await prisma.$transaction((tx) => novoSetor(tx, { userId: g.userId, rotulo: l.data.rotulo })); return NextResponse.json({ ok: true }, { status: 201 }); } catch (e) { return tratarErro(e); }
}
