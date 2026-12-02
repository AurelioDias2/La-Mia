import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { dataDoExpediente } from "@/lib/delivery-date";
import { ultimoSaldoFechado } from "@/lib/delivery-caixa";

// Último saldo contado — a tela de abertura mostra pra comparar com o dinheiro que está no caixa.
export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  return NextResponse.json(await ultimoSaldoFechado(prisma, dataDoExpediente()));
}
