import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export type NivelEstoque = "ADMIN" | "GESTOR" | "PRODUCAO" | "OPERADOR";
const ORDEM: Record<NivelEstoque, number> = { OPERADOR: 1, PRODUCAO: 2, GESTOR: 3, ADMIN: 4 };

/** Operador registra; Produção também produz; Gestor configura/aprova/vê custo; Admin (Diretora) tudo. */
export const podeProduzir = (n: NivelEstoque) => ORDEM[n] >= ORDEM.PRODUCAO;
export const podeGerir = (n: NivelEstoque) => ORDEM[n] >= ORDEM.GESTOR;
export const veCustos = podeGerir;
export const ehAdmin = (n: NivelEstoque) => n === "ADMIN";

/**
 * Acesso ao Estoque: Diretor/Admin sempre; funcionário só com User.stockAccess.
 * Confere no BANCO a cada uso, então liberar ou tirar acesso vale na hora (o servidor sempre valida — a tela só esconde botões).
 */
export async function requireEstoque() {
  const session = await getServerSession(authOptions);
  if (!session) return { session: null, nivel: null, error: "ACESSO_NAO_AUTORIZADO" as const };
  if (session.user.role === "DIRETOR_ADMIN") return { session, nivel: "ADMIN" as NivelEstoque, error: null };
  const u = await prisma.user.findUnique({ where: { id: session.user.id }, select: { status: true, stockAccess: true, mustChangePassword: true } });
  if (!u || u.status !== "ATIVO" || !u.stockAccess) return { session: null, nivel: null, error: "ACESSO_NAO_AUTORIZADO" as const };
  // Senha temporária: o servidor só deixa trocar a senha até ela ser trocada (a tela leva a pessoa pra lá).
  return { session, nivel: u.stockAccess as NivelEstoque, error: null, trocarSenha: u.mustChangePassword };
}
