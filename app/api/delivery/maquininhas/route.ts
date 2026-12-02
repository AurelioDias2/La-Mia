import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { maquininhaSchema } from "@/lib/delivery-validations";
import { criarMaquininha } from "@/lib/delivery-maquininhas";

// Maquininhas com quem está com cada uma agora (se estiver com alguém).
export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  const lista = await prisma.cardMachine.findMany({
    orderBy: [{ active: "desc" }, { label: "asc" }],
    include: {
      assignments: {
        where: { returnedAt: null },
        include: { motoboy: { select: { id: true, fullName: true, nickname: true } } },
      },
    },
  });
  return NextResponse.json(lista.map(({ assignments, ...m }) => ({ ...m, comQuem: assignments[0] ? { ...assignments[0].motoboy, desde: assignments[0].handedOutAt } : null })));
}

export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, maquininhaSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await criarMaquininha(prisma, session!.user.id, data), { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
