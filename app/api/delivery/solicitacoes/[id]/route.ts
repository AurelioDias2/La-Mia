import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { decisaoSchema } from "@/lib/delivery-validations";
import { parseBRL } from "@/lib/money";
import { resolverSolicitacao } from "@/lib/delivery-solicitacoes";

// Só a Administração aprova (e o sistema executa) ou recusa.
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, decisaoSchema);
  if (resposta) return resposta;
  const valor = data.value?.trim() ? parseBRL(data.value) : null;
  if (data.value?.trim() && (valor === null || valor <= 0)) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Valor inválido." }, { status: 400 });
  try {
    return NextResponse.json(await prisma.$transaction((tx) => resolverSolicitacao(tx, { adminId: session!.user.id, id: params.id, decisao: data.decisao, note: data.note, valueCents: valor })));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
