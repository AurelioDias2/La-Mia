import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";

// Lista de pessoas da loja pra escolher "quem errou" (ou "Ainda não identificado").
export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  const pessoas = await prisma.employee.findMany({
    where: { status: "ATIVO" },
    select: { fullName: true, functions: { where: { role: "PRINCIPAL" }, select: { jobFunction: { select: { name: true, sector: true } } } } },
    orderBy: { fullName: "asc" },
  });
  return NextResponse.json(pessoas.map((p) => ({ nome: p.fullName, setor: p.functions[0]?.jobFunction.sector ?? null, funcao: p.functions[0]?.jobFunction.name ?? null })));
}
