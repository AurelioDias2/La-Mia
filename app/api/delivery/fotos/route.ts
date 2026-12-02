import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { dataDoExpediente } from "@/lib/delivery-date";
import { listarFotos } from "@/lib/delivery-fotos";

const DATA = /^\d{4}-\d{2}-\d{2}$/;

// Galeria de conferência: todas as fotos do período com o que foi digitado e os alertas. Só Administração.
export async function GET(req: Request) {
  const { level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (level !== "ADMIN") return NextResponse.json({ error: "ACESSO_NAO_AUTORIZADO", message: "A conferência das fotos é da Administração." }, { status: 403 });
  const { searchParams } = new URL(req.url);
  const hoje = dataDoExpediente().toISOString().slice(0, 10);
  const de = DATA.test(searchParams.get("de") ?? "") ? searchParams.get("de")! : hoje;
  const ate = DATA.test(searchParams.get("ate") ?? "") ? searchParams.get("ate")! : de;
  if (ate < de || (new Date(ate).getTime() - new Date(de).getTime()) / 86400000 > 31) {
    return NextResponse.json({ error: "PERIODO_INVALIDO", message: "Período inválido (máximo 31 dias)." }, { status: 400 });
  }
  return NextResponse.json(await listarFotos(prisma, { de, ate }));
}
