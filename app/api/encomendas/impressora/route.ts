import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { lerImpressora, salvarImpressora } from "@/lib/enc-impressao-db";

// Todos leem (precisam saber qual impressora usar); só a Administração altera.
export async function GET() {
  const g = await exigir();
  if ("resposta" in g) return g.resposta;
  return NextResponse.json({ ...(await lerImpressora(prisma)), podeConfigurar: g.level === "ADMIN" });
}

const schema = z.object({ printerName: z.string().max(200).nullish(), connection: z.enum(["USB", "ETHERNET"]), paperWidthMm: z.number().int(), autoCut: z.boolean(), autoPrintOnCreate: z.boolean() });
export async function PUT(req: Request) {
  const g = await exigir("ADMIN");
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try { return NextResponse.json(await salvarImpressora(prisma, { ...l.data, printerName: l.data.printerName ?? null })); } catch (e) { return tratarErroEnc(e); }
}
