import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { motoboySchema } from "@/lib/delivery-validations";
import { criarMotoboy, movimentoDoMotoboy } from "@/lib/delivery-cadastros";

export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  const lista = await prisma.motoboy.findMany({ orderBy: [{ active: "desc" }, { fullName: "asc" }] });
  // `semMovimento`: não tem nada lançado (a Administração pode excluir se foi cadastrado em duplicidade).
  return NextResponse.json(await Promise.all(lista.map(async (m) => ({ ...m, semMovimento: (await movimentoDoMotoboy(prisma, m.id)).total === 0 }))));
}

export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();

  const parsed = motoboySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "DADOS_INVALIDOS", message: parsed.error.issues[0].message }, { status: 400 });
  }
  try {
    return NextResponse.json(await criarMotoboy(prisma, session!.user.id, parsed.data), { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
