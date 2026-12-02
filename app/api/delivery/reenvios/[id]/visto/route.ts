import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { marcarReenvioVisto } from "@/lib/delivery-ocorrencias";

// Administração abriu o caso: deixa de ser "novo".
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const { error } = await requireDirector();
  if (error) return naoAutorizado();
  await marcarReenvioVisto(prisma, { id: params.id });
  return NextResponse.json({ ok: true });
}
