import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigirAdm, lerCorpo, tratarErro } from "@/lib/folgas-api";
import { salvarPessoa } from "@/lib/folgas5x2-db";

const schema = z.object({ nome: z.string().optional(), setor: z.string().optional(), nota: z.string().nullable().optional(), coringa: z.boolean().optional(), ativa: z.boolean().optional(), de: z.string().nullable().optional(), ate: z.string().nullable().optional() });
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const g = await exigirAdm();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    await prisma.$transaction((tx) => salvarPessoa(tx, { userId: g.userId, id: params.id, ...l.data }));
    return NextResponse.json({ ok: true });
  } catch (e) { return tratarErro(e); }
}
