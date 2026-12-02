import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { naoAutorizado } from "@/lib/delivery-http";

// Só a Administração libera uma chave Pix alterada pra receber pagamento.
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();

  const m = await prisma.motoboy.findUnique({ where: { id: params.id } });
  if (!m) return NextResponse.json({ error: "NAO_ENCONTRADO" }, { status: 404 });

  const r = await prisma.$transaction(async (tx) => {
    const up = await tx.motoboy.update({ where: { id: params.id }, data: { pixPendingReview: false } });
    await logAudit(tx, { actorId: session!.user.id, action: "MOTOBOY_PIX_APPROVED", targetType: "Motoboy", targetId: params.id });
    return up;
  });
  return NextResponse.json(r);
}
