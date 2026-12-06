import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { exigirAdm, tratarErro } from "@/lib/folgas-api";
import { montarPlanilha } from "@/lib/folgas5x2-excel";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const g = await exigirAdm();
  if ("resposta" in g) return g.resposta;
  try {
    const u = new URL(req.url).searchParams;
    const { buffer, nome } = await montarPlanilha(prisma, u.get("de") ?? "", u.get("ate") ?? "");
    return new NextResponse(buffer, { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${nome}"`, "Cache-Control": "no-store" } });
  } catch (e) { return tratarErro(e); }
}
