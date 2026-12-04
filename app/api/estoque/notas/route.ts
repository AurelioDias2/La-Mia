import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { criarNota, hashDoArquivo, listarNotas, NotaDuplicadaError, parseNFeXml } from "@/lib/estoque-notas";
import { lerNotaComIA } from "@/lib/nota-ia";
import { erro } from "@/lib/estoque-core";
import { RegraDeliveryError } from "@/lib/delivery-errors";

export const maxDuration = 60;
const LIMITE = 4 * 1024 * 1024; // o limite de corpo da Vercel é 4,5 MB
const IMAGENS = ["image/jpeg", "image/png", "image/webp"];

export const GET = rota("OPERADOR", null, async ({ url }) => ({ notas: await listarNotas(prisma, { status: url.searchParams.get("status"), q: url.searchParams.get("q") }) }));

/** Envia a nota: XML (lido sem IA), PDF/foto (leitura por IA, se ligada) ou nenhum arquivo (digitação manual). O arquivo original sempre fica guardado. */
export const POST = rota("OPERADOR", null, async ({ req, userId }) => {
  const form = await req.formData().catch(() => null);
  if (!form) throw erro("ENVIO_INVALIDO", "Não consegui receber o arquivo. Tente de novo.");
  const arq = form.get("arquivo");
  const confirmar = form.get("confirmarDuplicado") === "1";
  let kind: "XML" | "PDF" | "FOTO" | "MANUAL" = "MANUAL";
  let arquivo: { nome: string; mime: string; dados: Buffer } | null = null;
  let lida = null as Awaited<ReturnType<typeof lerNotaComIA>>["lida"];
  let readStatus: "LIDO" | "PARCIAL" | "FALHOU" | "MANUAL" = "MANUAL";
  let mensagem: string | undefined;
  if (arq instanceof File && arq.size > 0) {
    if (arq.size > LIMITE) throw erro("ARQUIVO_GRANDE", "O arquivo passa de 4 MB. Envie uma foto menor ou o XML da nota.");
    const dados = Buffer.from(await arq.arrayBuffer());
    const nome = (arq.name || "nota").slice(0, 120);
    const ehXml = /\.xml$/i.test(nome) || arq.type.includes("xml") || dados.subarray(0, 200).toString("utf8").trimStart().startsWith("<?xml") || dados.subarray(0, 200).toString("utf8").includes("<nfeProc");
    const ehPdf = arq.type === "application/pdf" || dados.subarray(0, 5).toString("latin1") === "%PDF-";
    const ehImg = IMAGENS.includes(arq.type);
    if (!ehXml && !ehPdf && !ehImg) throw erro("ARQUIVO_INVALIDO", "Envie o XML, um PDF ou uma foto (JPG, PNG) da nota.");
    const mime = ehXml ? "text/xml" : ehPdf ? "application/pdf" : arq.type;
    arquivo = { nome, mime, dados };
    kind = ehXml ? "XML" : ehPdf ? "PDF" : "FOTO";
    // o mesmo arquivo de novo? avisa antes de gastar leitura
    const jaTem = !confirmar ? await prisma.stockInvoice.findFirst({ where: { fileHash: hashDoArquivo(dados), status: { not: "CANCELADA" } }, select: { id: true, status: true } }) : null;
    if (jaTem) throw new NotaDuplicadaError(jaTem.id, jaTem.status, "o mesmo arquivo já foi enviado");
    if (ehXml) {
      try { lida = parseNFeXml(dados.toString("utf8")); readStatus = "LIDO"; } catch (e) { if (e instanceof RegraDeliveryError) { readStatus = "FALHOU"; mensagem = e.message; } else throw e; }
    } else {
      const r = await lerNotaComIA({ base64: dados.toString("base64"), mimeType: mime as never });
      lida = r.lida; readStatus = r.readStatus; mensagem = r.mensagem;
    }
  }
  const nota = await transacao((tx) => criarNota(tx, { userId, kind, lida, readStatus, arquivo, confirmarDuplicado: confirmar }));
  return NextResponse.json({ id: nota.id, readStatus: nota.readStatus, mensagem, linhas: nota.lines.length });
});
