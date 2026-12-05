import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigir, tratarErroEnc } from "@/lib/enc-api";
import { filaDeComprovantes, receberComprovante, detectarArquivo, TAMANHO_MAX_ANEXO } from "@/lib/enc-pagamentos";
import { lerComprovante } from "@/lib/enc-comprovante-ia";
import { normalizarTelefone } from "@/lib/enc-tempo";
import { RegraEncomendaError } from "@/lib/enc-catalogo-db";

export const maxDuration = 60;

export async function GET() {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  try { return NextResponse.json({ itens: await filaDeComprovantes(prisma), nivel: g.level }); } catch (e) { return tratarErroEnc(e); }
}

// "Recebi um comprovante": multipart (file, phone?, orderId?, valor?). Guarda o original ANTES de ler; a IA só sugere os campos.
export async function POST(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "REQUISICAO_INVALIDA", message: "Anexe a foto, o print ou o PDF do comprovante." }, { status: 400 });
  if (file.size > TAMANHO_MAX_ANEXO) return NextResponse.json({ error: "ARQUIVO", message: "Arquivo grande demais (máximo de 4 MB)." }, { status: 413 });
  const telTxt = String(form?.get("phone") ?? "").trim();
  const phone = telTxt ? normalizarTelefone(telTxt) : null;
  if (telTxt && !phone) return NextResponse.json({ error: "TELEFONE", message: "Telefone inválido (informe DDD + número)." }, { status: 400 });
  const orderId = String(form?.get("orderId") ?? "") || null;
  try {
    const buf = Buffer.from(await file.arrayBuffer());
    const mime = detectarArquivo(buf);
    if (!mime) throw new RegraEncomendaError("ARQUIVO", "Envie uma foto (JPEG, PNG, WebP) ou um PDF.");
    const lido = await lerComprovante({ base64: buf.toString("base64"), mimeType: mime });
    const r = await prisma.$transaction((tx) => receberComprovante(tx, { userId: g.userId, arquivo: buf, phone, orderId, dados: lido.dados, aiRead: lido.bruto }));
    return NextResponse.json({ ...r, leitura: { status: lido.status, dados: lido.dados, situacao: lido.situacao ?? null } }, { status: 201 });
  } catch (e) { return tratarErroEnc(e); }
}
