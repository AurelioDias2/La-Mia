import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exigir, lerCorpo, tratarErroEnc } from "@/lib/enc-api";
import { logAudit } from "@/lib/audit";
import { criarAcessoEncomendas } from "@/lib/enc-acessos";

// Quem usa as Encomendas (mesma sessão do Delivery). Só a Administração libera ou tira acesso; vale na hora.
export async function GET() {
  const g = await exigir("ADMIN");
  if ("resposta" in g) return g.resposta;
  const us = await prisma.user.findMany({ where: { role: "FUNCIONARIO", status: "ATIVO" }, select: { id: true, username: true, ordersAccess: true, deliveryAccess: true, stockAccess: true, employee: { select: { fullName: true } } }, orderBy: { username: "asc" } });
  return NextResponse.json({ itens: us.map((u) => ({ id: u.id, nome: u.employee?.fullName ?? u.username, usuario: u.username, ordersAccess: u.ordersAccess, deliveryAccess: u.deliveryAccess, temEstoque: !!u.stockAccess })) });
}

const schema = z.object({ userId: z.string(), nivel: z.enum(["OPERACIONAL", "RESPONSAVEL"]).nullable() });
export async function PATCH(req: Request) {
  const g = await exigir("ADMIN");
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, schema);
  if (l.resposta) return l.resposta;
  try {
    const u = await prisma.user.findFirst({ where: { id: l.data.userId, role: "FUNCIONARIO" }, select: { id: true } });
    if (!u) return NextResponse.json({ error: "NAO_ENCONTRADO", message: "Usuário não encontrado." }, { status: 404 });
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: u.id }, data: { ordersAccess: l.data.nivel } });
      await logAudit(tx, { actorId: g.userId, action: "ENCOMENDAS_ACESSO_ALTERADO", targetType: "User", targetId: u.id, metadata: { nivel: l.data.nivel } });
    });
    return NextResponse.json({ ok: true });
  } catch (e) { return tratarErroEnc(e); }
}

const criarSchema = z.object({ usuario: z.string().min(1, "Escreva o usuário."), senha: z.string().min(1, "Escreva a senha temporária."), nivel: z.enum(["OPERACIONAL", "RESPONSAVEL"]) });
// Cria um login novo (senha temporária; a pessoa troca no primeiro acesso).
export async function POST(req: Request) {
  const g = await exigir("ADMIN");
  if ("resposta" in g) return g.resposta;
  const l = await lerCorpo(req, criarSchema);
  if (l.resposta) return l.resposta;
  try {
    const r = await prisma.$transaction((tx) => criarAcessoEncomendas(tx, { adminId: g.userId, usuario: l.data.usuario, senha: l.data.senha, nivel: l.data.nivel }));
    return NextResponse.json(r, { status: 201 });
  } catch (e) { return tratarErroEnc(e); }
}
