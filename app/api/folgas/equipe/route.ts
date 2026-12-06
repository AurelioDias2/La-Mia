import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigirAdm, lerCorpo, tratarErro } from "@/lib/folgas-api";
import { importarEquipe, lerPessoas, lerSetores, salvarPessoa } from "@/lib/folgas5x2-db";

export const dynamic = "force-dynamic";
export async function GET() {
  const g = await exigirAdm();
  if ("resposta" in g) return g.resposta;
  const [pessoas, setores] = await Promise.all([lerPessoas(prisma, true), lerSetores(prisma)]);
  return NextResponse.json({ pessoas, setores });
}

const schema = z.union([
  z.object({ texto: z.string().min(3), confirmar: z.boolean().optional() }),
  z.object({ pessoa: z.object({ nome: z.string().min(2), setor: z.string().min(1), nota: z.string().nullable().optional(), coringa: z.boolean().optional(), de: z.string().nullable().optional(), ate: z.string().nullable().optional() }) }),
]);
export async function POST(req: Request) {
  const g = await exigirAdm();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  const d = l.data;
  try {
    if ("texto" in d) return NextResponse.json(await prisma.$transaction((tx) => importarEquipe(tx, { userId: g.userId, texto: d.texto, confirmar: d.confirmar === true })));
    const p = d.pessoa;
    const nova = await prisma.$transaction((tx) => salvarPessoa(tx, { userId: g.userId, nome: p.nome, setor: p.setor, nota: p.nota, coringa: p.coringa, de: p.de, ate: p.ate }));
    return NextResponse.json({ id: nova.id }, { status: 201 });
  } catch (e) { return tratarErro(e); }
}
