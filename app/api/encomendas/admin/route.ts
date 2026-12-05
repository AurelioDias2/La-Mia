import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { cardapioParaAdmin, editarCatalogo, type AcaoAdminCatalogo } from "@/lib/enc-catalogo-db";

// Só a Administração cadastra/edita produtos, sabores, preços, horários e datas bloqueadas. Tudo vai para a auditoria.
export async function GET() {
  const g = await exigir("ADMIN");
  if ("resposta" in g) return g.resposta;
  try { return NextResponse.json(await cardapioParaAdmin(prisma)); } catch (e) { return tratarErroEnc(e); }
}

const n = z.number().int();
const schema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("config"), depositPercent: n.optional(), fruitAddonCents: n.optional(), minLeadDays: n.optional(), maxLeadDays: n.optional(), slotStepMin: n.optional(), preBookingHours: n.optional() }),
  z.object({ acao: z.literal("horario"), weekday: n, enabled: z.boolean(), openMin: n, closeMin: n }),
  z.object({ acao: z.literal("bloquear-data"), dataIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), motivo: z.string().max(200) }),
  z.object({ acao: z.literal("desbloquear-data"), id: z.string() }),
  z.object({ acao: z.literal("produto-ativo"), id: z.string(), active: z.boolean() }),
  z.object({ acao: z.literal("produto-minimos"), id: z.string(), minUnits: n, minPerFlavor: n }),
  z.object({ acao: z.literal("sabor-salvar"), id: z.string().optional(), productId: z.string(), name: z.string().max(80), unitPriceCents: n, active: z.boolean() }),
  z.object({ acao: z.literal("componente-salvar"), id: z.string().optional(), role: z.enum(["MASSA", "RECHEIO"]), name: z.string().max(80), category: z.enum(["TRADICIONAL", "ESPECIAL"]), active: z.boolean() }),
  z.object({ acao: z.literal("combo-salvar"), id: z.string().optional(), name: z.string().max(100), massaId: z.string(), recheioId: z.string(), active: z.boolean() }),
  z.object({ acao: z.literal("preco-cookao"), id: z.string(), priceCents: n, active: z.boolean() }),
]);

export async function POST(req: Request) {
  const g = await exigir("ADMIN");
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    await prisma.$transaction((tx) => editarCatalogo(tx, g.userId, l.data as AcaoAdminCatalogo));
    return NextResponse.json({ ok: true });
  } catch (e) { return tratarErroEnc(e); }
}
