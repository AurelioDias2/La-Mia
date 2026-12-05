import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { decidirAutorizacao, nomesDeUsuarios } from "@/lib/enc-pedidos";
import { isoDe } from "@/lib/enc-tempo";

export async function GET() {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const lista = await prisma.orderAuthorization.findMany({ where: { status: "PENDENTE" }, include: { order: { select: { id: true, number: true, customerName: true, pickupDate: true, totalCents: true } } }, orderBy: { requestedAt: "asc" } });
  const nomes = await nomesDeUsuarios(prisma, lista.map((a) => a.requestedById));
  return NextResponse.json({ itens: lista.map((a) => ({ id: a.id, rule: a.rule, justification: a.justification, valueCents: a.valueCents, pedidoPor: nomes.get(a.requestedById) ?? "—", em: a.requestedAt.toISOString(), order: { id: a.order.id, number: a.order.number, customerName: a.order.customerName, pickupDate: a.order.pickupDate ? isoDe(a.order.pickupDate) : null, totalCents: a.order.totalCents } })), nivel: g.level });
}

const schema = z.object({ id: z.string(), aprovar: z.boolean(), nota: z.string().max(500).nullish() });
// Só a Administração decide (e a aprovação nunca equivale a confirmação bancária).
export async function POST(req: Request) {
  const g = await exigir("ADMIN");
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    await prisma.$transaction((tx) => decidirAutorizacao(tx, { authId: l.data.id, adminId: g.userId, aprovar: l.data.aprovar, nota: l.data.nota }));
    return NextResponse.json({ ok: true });
  } catch (e) { return tratarErroEnc(e); }
}
