import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { listarDestinatarios, salvarDestinatario } from "@/lib/enc-dia";

// Quem recebe a lista das encomendas do dia seguinte na abertura do caixa. Só a Administração mexe.
export async function GET() {
  const g = await exigir("RESPONSAVEL");
  if ("resposta" in g) return g.resposta;
  return NextResponse.json({ itens: await listarDestinatarios(prisma) });
}

const schema = z.object({ id: z.string().optional(), nome: z.string().min(1), telefone: z.string().min(1), ativo: z.boolean().optional() });

export async function POST(req: Request) {
  const g = await exigir("ADMIN");
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    await salvarDestinatario(prisma, { adminId: g.userId, id: l.data.id, nome: l.data.nome, telefone: l.data.telefone, ativo: l.data.ativo });
    return NextResponse.json({ itens: await listarDestinatarios(prisma) });
  } catch (e) { return tratarErroEnc(e); }
}
