import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { carregarCatalogo, configDeRegras } from "@/lib/enc-catalogo-db";
import { comAgendasFechadas } from "@/lib/enc-agenda-fechada";
import { calcularItens } from "@/lib/enc-preco";
import { entradaMinima, validarAgendamento } from "@/lib/enc-regras";
import { dataDoExpediente } from "@/lib/delivery-date";
import { dataDeIso } from "@/lib/enc-tempo";
import { dataIsoSchema, horarioSchema, itemSchema } from "@/lib/enc-validations";

// Calculadora de orçamento: só calcula (não grava nada).
const schema = z.object({ itens: z.array(itemSchema).max(20), dataIso: dataIsoSchema, horario: horarioSchema });
export async function POST(req: Request) {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    const [cat, cfg] = await Promise.all([carregarCatalogo(prisma), configDeRegras(prisma)]);
    const r = calcularItens(cat, l.data.itens);
    const entrada = entradaMinima(r.totalCents, cfg.depositPercent);
    const violacoes = l.data.dataIso && !g.especial ? validarAgendamento(await comAgendasFechadas(prisma, cfg), { data: dataDeIso(l.data.dataIso), minutos: l.data.horario ?? null, hoje: dataDoExpediente() }) : [];
    return NextResponse.json({ ...r, entradaCents: entrada, restanteCents: r.totalCents - entrada, depositPercent: cfg.depositPercent, violacoes });
  } catch (e) { return tratarErroEnc(e); }
}
