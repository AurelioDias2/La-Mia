import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { motoboyEdicaoSchema } from "@/lib/delivery-validations";
import { editarMotoboy } from "@/lib/delivery-cadastros";

// Edita ou inativa (nunca exclui: motoboy tem histórico financeiro).
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();

  const parsed = motoboyEdicaoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "DADOS_INVALIDOS", message: parsed.error.issues[0].message }, { status: 400 });
  }
  try {
    return NextResponse.json(await prisma.$transaction((tx) => editarMotoboy(tx, session!.user.id, params.id, parsed.data)));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
