import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery, requireDirector } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { bairroEdicaoSchema } from "@/lib/delivery-validations";
import { editarBairro } from "@/lib/delivery-cadastros";
import { parseBRL } from "@/lib/money";

// Histórico de taxas do bairro.
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  const historico = await prisma.neighborhoodFeeHistory.findMany({
    where: { neighborhoodId: params.id },
    orderBy: { changedAt: "desc" },
  });
  return NextResponse.json(historico);
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();

  const parsed = bairroEdicaoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "DADOS_INVALIDOS", message: parsed.error.issues[0].message }, { status: 400 });
  }
  let internalFeeCents: number | undefined;
  if (parsed.data.fee !== undefined) {
    const f = parseBRL(parsed.data.fee);
    if (f === null) return NextResponse.json({ error: "DADOS_INVALIDOS", message: "Taxa inválida." }, { status: 400 });
    internalFeeCents = f;
  }
  try {
    const b = await prisma.$transaction((tx) =>
      editarBairro(tx, session!.user.id, params.id, {
        name: parsed.data.name, aliases: parsed.data.aliases, active: parsed.data.active, internalFeeCents,
      })
    );
    return NextResponse.json(b);
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
