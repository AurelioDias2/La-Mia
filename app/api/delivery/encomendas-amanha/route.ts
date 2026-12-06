import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { dataDoExpediente } from "@/lib/delivery-date";
import { envioPendente, proximoDiaDeRetirada, registrarEnvioDoDia, statusDoDia } from "@/lib/enc-dia";
import { configDeRegras } from "@/lib/enc-catalogo-db";
import { isoDe } from "@/lib/enc-tempo";
import { encomendasAtivo } from "@/lib/modulos";

// Lista das encomendas do dia seguinte (agenda fechada ao abrir o caixa) e quem já recebeu. Vale para quem tem Delivery.
export async function GET(req: Request) {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (!encomendasAtivo()) return NextResponse.json({ error: "MODULO_DESATIVADO", message: "O módulo de Encomendas está desativado por enquanto." }, { status: 404 });
  try {
    const hoje = dataDoExpediente();
    const pedida = new URL(req.url).searchParams.get("data");
    const iso = pedida && /^\d{4}-\d{2}-\d{2}$/.test(pedida) ? pedida : (await envioPendente(prisma, hoje)) ?? isoDe(proximoDiaDeRetirada(await configDeRegras(prisma), hoje));
    return NextResponse.json(await statusDoDia(prisma, iso));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}

const schema = z.object({ dataIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), recipientId: z.string().min(1) });

// Marca que a lista foi enviada a um destinatário (só depois de abrir o WhatsApp e mandar de verdade).
export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (!encomendasAtivo()) return NextResponse.json({ error: "MODULO_DESATIVADO", message: "O módulo de Encomendas está desativado por enquanto." }, { status: 404 });
  const { data, resposta } = await lerCorpo(req, schema);
  if (resposta) return resposta;
  try {
    await prisma.$transaction((tx) => registrarEnvioDoDia(tx, { dataIso: data.dataIso, recipientId: data.recipientId, userId: session!.user.id }));
    return NextResponse.json(await statusDoDia(prisma, data.dataIso));
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
