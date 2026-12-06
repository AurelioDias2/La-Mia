import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { importarEncomendas, previaImportacao } from "@/lib/enc-importacao";

// Importação de encomendas já combinadas. Só a Administração. confirmar=false só mostra o que seria criado.
const schema = z.object({ texto: z.string().min(10).max(40000), confirmar: z.boolean().optional() });
export async function POST(req: Request) {
  const g = await exigir("ADMIN");
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    if (!l.data.confirmar) {
      const p = await previaImportacao(prisma, l.data.texto);
      return NextResponse.json({ ...p, itens: p.itens.map((i) => ({ ...i, plano: { ...i.plano, itens: undefined } })) });
    }
    return NextResponse.json(await prisma.$transaction((tx) => importarEncomendas(tx, { userId: g.userId, texto: l.data.texto }), { timeout: 60000 }));
  } catch (e) { return tratarErroEnc(e); }
}
