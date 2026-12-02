import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";

// Foto privada: só quem tem acesso ao Delivery (ou é admin) enxerga, nunca pública.
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();

  const ev = await prisma.evidence.findUnique({ where: { id: params.id } });
  if (!ev) return NextResponse.json({ error: "NAO_ENCONTRADO" }, { status: 404 });

  return new NextResponse(new Uint8Array(ev.data), {
    headers: {
      "Content-Type": ev.mimeType,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  });
}
