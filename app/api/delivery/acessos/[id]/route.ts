import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { alterarAcesso, novaSenhaAcesso } from "@/lib/delivery-acessos";

const schema = z.object({
  action: z.enum(["NOVA_SENHA", "ALTERAR"]),
  status: z.enum(["ATIVO", "INATIVO"]).optional(),
  level: z.enum(["OPERACIONAL", "RESPONSAVEL"]).optional(),
});

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, schema);
  if (resposta) return resposta;
  try {
    const r = data.action === "NOVA_SENHA"
      ? await prisma.$transaction((tx) => novaSenhaAcesso(tx, { adminId: session!.user.id, userId: params.id }))
      : await prisma.$transaction((tx) => alterarAcesso(tx, { adminId: session!.user.id, userId: params.id, status: data.status, level: data.level }));
    return NextResponse.json(r);
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
