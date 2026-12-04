import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireEstoque, podeGerir } from "@/lib/estoque-permissoes";

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const { session, nivel, error } = await requireEstoque();
  if (error || !session || !nivel) return NextResponse.json({ error: "ACESSO_NAO_AUTORIZADO" }, { status: 401 });
  const p = await prisma.stockLoss.findUnique({ where: { id: params.id }, select: { photo: true, photoMime: true, createdById: true } });
  if (!p?.photo || !p.photoMime || (!podeGerir(nivel) && p.createdById !== session.user.id)) return NextResponse.json({ error: "SEM_FOTO" }, { status: 404 });
  return new NextResponse(new Uint8Array(p.photo), { headers: { "Content-Type": p.photoMime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" } });
}
