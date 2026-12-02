import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireDirector } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { criarAcessoDelivery, listarAcessos } from "@/lib/delivery-acessos";

// Logins só do Delivery (sem ficha de funcionário). Só a Administração.
export async function GET() {
  const { error } = await requireDirector();
  if (error) return naoAutorizado();
  return NextResponse.json(await listarAcessos(prisma));
}

const criarSchema = z.object({ nome: z.string().trim().max(40).optional().nullable(), usuario: z.string().trim().max(30).optional().nullable(), senha: z.string().max(72).optional().nullable(), level: z.enum(["OPERACIONAL", "RESPONSAVEL"]).default("OPERACIONAL") });

export async function POST(req: Request) {
  const { session, error } = await requireDirector();
  if (error) return naoAutorizado();
  const { data, resposta } = await lerCorpo(req, criarSchema);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => criarAcessoDelivery(tx, { adminId: session!.user.id, nome: data.nome, level: data.level, usuario: data.usuario, senha: data.senha })), { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
