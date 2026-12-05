import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { diasComExpediente, valoresDoDia } from "@/lib/delivery-valores-dia";

// Quanto cada motoboy fez em um dia (também dias já encerrados). Administração e Responsável; só a Administração muda o valor.
export async function GET(req: Request) {
  const { level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (level !== "ADMIN" && level !== "RESPONSAVEL") {
    return NextResponse.json({ error: "ACESSO_NAO_AUTORIZADO", message: "Os valores dos motoboys são da Administração e do responsável pelo setor." }, { status: 403 });
  }
  const data = new URL(req.url).searchParams.get("data");
  try {
    const dias = await diasComExpediente(prisma);
    if (!data) return NextResponse.json({ dias, dia: null });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return NextResponse.json({ error: "DIA_INVALIDO", message: "Dia inválido." }, { status: 400 });
    return NextResponse.json({ dias, dia: await valoresDoDia(prisma, new Date(`${data}T00:00:00.000Z`)) });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
