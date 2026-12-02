import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { dataDoExpediente } from "@/lib/delivery-date";
import { analisarErros, analisarPeriodo } from "@/lib/delivery-analises";

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DIAS = 93;

// Quanto cada motoboy fez no período + taxas manuais pra avaliar. Só Administração e Responsável pelo setor.
export async function GET(req: Request) {
  const { level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  if (level !== "ADMIN" && level !== "RESPONSAVEL") {
    return NextResponse.json({ error: "ACESSO_NAO_AUTORIZADO", message: "As análises são da Administração e do responsável pelo setor." }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const hoje = dataDoExpediente();
  const de = DATA.test(searchParams.get("de") ?? "") ? new Date(`${searchParams.get("de")}T00:00:00.000Z`) : hoje;
  const ate = DATA.test(searchParams.get("ate") ?? "") ? new Date(`${searchParams.get("ate")}T00:00:00.000Z`) : de;
  if (Number.isNaN(de.getTime()) || Number.isNaN(ate.getTime()) || ate < de) {
    return NextResponse.json({ error: "PERIODO_INVALIDO", message: "Período inválido." }, { status: 400 });
  }
  if ((ate.getTime() - de.getTime()) / 86400000 > MAX_DIAS) {
    return NextResponse.json({ error: "PERIODO_INVALIDO", message: `Escolha no máximo ${MAX_DIAS} dias por consulta.` }, { status: 400 });
  }
  const [analise, erros] = await Promise.all([analisarPeriodo(prisma, de, ate), analisarErros(prisma, de, ate)]);
  return NextResponse.json({ ...analise, erros });
}
