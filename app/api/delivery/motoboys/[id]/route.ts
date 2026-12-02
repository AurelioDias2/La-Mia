import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery, requireDirector } from "@/lib/session";
import { naoAutorizado, soAdministracao, tratarErroDelivery } from "@/lib/delivery-http";
import { motoboyEdicaoSchema } from "@/lib/delivery-validations";
import { editarMotoboy, excluirMotoboySemMovimento } from "@/lib/delivery-cadastros";

// Edita ou inativa (nunca exclui: motoboy tem histórico financeiro).
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const { session, level, error } = await requireDelivery();
  if (error) return naoAutorizado();

  const parsed = motoboyEdicaoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "DADOS_INVALIDOS", message: parsed.error.issues[0].message }, { status: 400 });
  }
  // Inativar/reativar é só da Administração (quem só registra pede em “Pedir correção”).
  if (parsed.data.active !== undefined && level !== "ADMIN") return soAdministracao();
  try {
    return NextResponse.json(await prisma.$transaction((tx) => editarMotoboy(tx, session!.user.id, params.id, parsed.data)));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}

// Só a Administração, e só motoboy sem nenhum lançamento (cadastro em duplicidade). Quem tem histórico só é inativado.
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  try {
    return NextResponse.json(await prisma.$transaction((tx) => excluirMotoboySemMovimento(tx, { userId: session!.user.id, motoboyId: params.id })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
