import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";
import { checklistDoDia } from "@/lib/delivery-checklist";

// Checklist do dia (todo mundo) + parte da Administração (só ADMIN).
export async function GET() {
  const { level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  return NextResponse.json(await checklistDoDia(prisma, { admin: level === "ADMIN" }));
}
