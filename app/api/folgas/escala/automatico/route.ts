import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigirAdm, lerCorpo } from "@/lib/folgas-api";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { gerarEscala, restaurarRegrasPadrao } from "@/lib/folgas5x2-db";
import { segundaDe, somaDias } from "@/lib/folgas5x2";

export const maxDuration = 60;
const schema = z.object({ dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), semanas: z.number().int().min(1).max(8).optional() });

/**
 * "Montar tudo automático": volta as regras ao essencial e monta as próximas semanas, uma de cada vez
 * (cada semana é salva sozinha, então uma falha não perde o que já foi montado). Ajustes manuais ficam.
 */
export async function POST(req: Request) {
  const g = await exigirAdm();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  const inicio = segundaDe(l.data.dia);
  const total = l.data.semanas ?? 4;
  let feitas = 0, folgas = 0;
  try {
    await prisma.$transaction((tx) => restaurarRegrasPadrao(tx, g.userId));
    for (let i = 0; i < total; i++) {
      const r = await prisma.$transaction((tx) => gerarEscala(tx, { userId: g.userId, dia: somaDias(inicio, 7 * i), semanas: 1, manterAjustes: true }), { maxWait: 10000, timeout: 20000 });
      feitas++; folgas += r.folgasCriadas;
    }
    return NextResponse.json({ semanas: feitas, folgasCriadas: folgas });
  } catch (e) {
    if (e instanceof RegraDeliveryError) return NextResponse.json({ error: e.codigo, message: e.message }, { status: 409 });
    console.error("[folgas] erro ao montar automático", e);
    const detalhe = e instanceof Error ? e.message.split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 300) : String(e);
    return NextResponse.json({ error: "ERRO_AO_MONTAR", message: `Montei ${feitas} de ${total} semanas e parei por um erro: ${detalhe}` }, { status: 500 });
  }
}
