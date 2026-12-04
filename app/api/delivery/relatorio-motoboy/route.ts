import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { dataDoExpediente } from "@/lib/delivery-date";
import { relatorioMotoboy, relatorioTodosMotoboys } from "@/lib/delivery-relatorio-motoboy";

const DATA = /^\d{4}-\d{2}-\d{2}$/;

// Tudo que um motoboy fez no período (?motoboyId=&de=&ate=); motoboyId=todos traz todos de uma vez. Todo mundo do Delivery vê; pagamentos só Administração/Responsável.
export async function GET(req: Request) {
  const { level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const { searchParams } = new URL(req.url);
  const motoboyId = searchParams.get("motoboyId") ?? "";
  if (!motoboyId) return NextResponse.json({ error: "DADOS_INVALIDOS", message: "Escolha o motoboy." }, { status: 400 });
  const hoje = dataDoExpediente();
  const de = DATA.test(searchParams.get("de") ?? "") ? new Date(`${searchParams.get("de")}T00:00:00.000Z`) : hoje;
  const ate = DATA.test(searchParams.get("ate") ?? "") ? new Date(`${searchParams.get("ate")}T00:00:00.000Z`) : de;
  if (Number.isNaN(de.getTime()) || Number.isNaN(ate.getTime()) || ate < de || (ate.getTime() - de.getTime()) / 86400000 > 93) {
    return NextResponse.json({ error: "PERIODO_INVALIDO", message: "Período inválido (máximo 93 dias)." }, { status: 400 });
  }
  try {
    const comPagamentos = level === "ADMIN" || level === "RESPONSAVEL";
    // "todos" = o relatório de cada motoboy, separado, de uma vez só.
    const podeAjustar = level === "ADMIN";
    if (motoboyId === "todos") return NextResponse.json({ todos: true, podeAjustar, ...(await relatorioTodosMotoboys(prisma, { de, ate, comPagamentos })) });
    return NextResponse.json({ podeAjustar, ...(await relatorioMotoboy(prisma, { motoboyId, de, ate, comPagamentos })) });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
