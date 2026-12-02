import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, soAdministracao, tratarErroDelivery } from "@/lib/delivery-http";
import { maquininhaEdicaoSchema } from "@/lib/delivery-validations";
import { editarMaquininha } from "@/lib/delivery-maquininhas";

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const { session, level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, maquininhaEdicaoSchema);
  if (resposta) return resposta;
  if (data.active !== undefined && level !== "ADMIN") return soAdministracao();
  try {
    return NextResponse.json(await prisma.$transaction((tx) => editarMaquininha(tx, session!.user.id, params.id, data)));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
