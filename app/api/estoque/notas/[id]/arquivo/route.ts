import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireEstoque } from "@/lib/estoque-permissoes";

/** O documento original da nota (prova). Só quem tem acesso ao Estoque; sempre baixado/aberto sem executar nada (XML sai como texto). */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const { error } = await requireEstoque();
  if (error) return NextResponse.json({ error: "ACESSO_NAO_AUTORIZADO" }, { status: 401 });
  const n = await prisma.stockInvoice.findUnique({ where: { id: params.id }, select: { fileData: true, fileMime: true, fileName: true } });
  if (!n?.fileData || !n.fileMime) return NextResponse.json({ error: "SEM_ARQUIVO" }, { status: 404 });
  const mime = n.fileMime === "text/xml" ? "text/plain; charset=utf-8" : n.fileMime;
  return new NextResponse(new Uint8Array(n.fileData), { headers: { "Content-Type": mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store", "Content-Disposition": `inline; filename="${(n.fileName ?? "nota").replace(/[^\w.\-]/g, "_")}"` } });
}
