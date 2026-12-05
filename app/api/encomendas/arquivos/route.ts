import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigir, tratarErroEnc } from "@/lib/enc-api";
import { salvarAnexo, TAMANHO_MAX_ANEXO } from "@/lib/enc-pagamentos";

// Upload genérico (ex.: comprovante de estorno, print do formulário). Fica privado.
export async function POST(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "REQUISICAO_INVALIDA", message: "Anexe o arquivo." }, { status: 400 });
  if (file.size > TAMANHO_MAX_ANEXO) return NextResponse.json({ error: "ARQUIVO", message: "Arquivo grande demais (máximo de 4 MB)." }, { status: 413 });
  try {
    const a = await prisma.$transaction(async (tx) => salvarAnexo(tx, { kind: "OUTRO", data: Buffer.from(await file.arrayBuffer()), userId: g.userId, orderId: String(form?.get("orderId") ?? "") || null }));
    return NextResponse.json({ id: a.id }, { status: 201 });
  } catch (e) { return tratarErroEnc(e); }
}
