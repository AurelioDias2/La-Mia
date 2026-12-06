import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigirAdm, tratarErro } from "@/lib/folgas-api";
import { escalaDaSemana } from "@/lib/folgas5x2-db";
import { segundaDe } from "@/lib/folgas5x2";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const g = await exigirAdm();
  if ("resposta" in g) return g.resposta;
  try {
    const dia = new URL(req.url).searchParams.get("dia") ?? segundaDe(new Date().toLocaleDateString("sv-SE", { timeZone: "America/Fortaleza" }));
    return NextResponse.json(await escalaDaSemana(prisma, dia));
  } catch (e) { return tratarErro(e); }
}
