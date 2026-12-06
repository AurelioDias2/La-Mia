import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { registrarImpressoes } from "@/lib/enc-impressao-db";

const schema = z.object({
  batchId: z.string().max(60).nullish(),
  itens: z.array(z.object({ orderId: z.string(), hash: z.string().min(8).max(64), status: z.enum(["ENVIADA", "FALHA"]), error: z.string().max(400).nullish(), mode: z.enum(["QZ", "NAVEGADOR"]) })).min(1).max(100),
});

// Registra quem imprimiu, quando e se o envio à impressora deu certo (falha NÃO conta como impressa).
export async function POST(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => registrarImpressoes(tx, { userId: g.userId, userName: g.nome, itens: l.data.itens, batchId: l.data.batchId })));
  } catch (e) { return tratarErroEnc(e); }
}
