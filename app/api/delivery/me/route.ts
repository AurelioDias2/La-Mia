import { NextResponse } from "next/server";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado } from "@/lib/delivery-http";

// Nível de acesso de quem está logado (a tela usa pra esconder o que só a Administração pode).
export async function GET() {
  const { session, level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  return NextResponse.json({ name: session!.user.name, level });
}
