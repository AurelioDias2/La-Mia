import { prisma } from "@/lib/prisma";
import { exigir } from "@/lib/enc-api";

// Arquivo privado: só sai para quem está logado e tem acesso às Encomendas. Nunca é link público.
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const a = await prisma.orderAttachment.findUnique({ where: { id: params.id } });
  if (!a) return new Response("Não encontrado", { status: 404 });
  return new Response(new Uint8Array(a.data), { headers: { "Content-Type": a.mimeType, "Cache-Control": "private, no-store", "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff" } });
}
