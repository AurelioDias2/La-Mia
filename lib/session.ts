import { encomendasAtivo } from "@/lib/modulos";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function requireDirector() {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "DIRETOR_ADMIN") {
    return { session: null, error: "ACESSO_NAO_AUTORIZADO" as const };
  }
  return { session, error: null };
}

export async function requireEmployee() {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "FUNCIONARIO" || !session.user.employeeId) {
    return { session: null, error: "ACESSO_NAO_AUTORIZADO" as const };
  }
  return { session, error: null };
}

export async function requireAnyUser() {
  const session = await getServerSession(authOptions);
  if (!session) return { session: null, error: "ACESSO_NAO_AUTORIZADO" as const };
  return { session, error: null };
}

/**
 * Acesso ao módulo Delivery: Diretor/Admin sempre; funcionário só se a
 * Administração liberou (User.deliveryAccess). Confere no BANCO a cada uso
 * (não no token do login), então liberar ou tirar o acesso vale na hora.
 */
export async function requireDelivery() {
  const session = await getServerSession(authOptions);
  if (!session) return { session: null, level: null, error: "ACESSO_NAO_AUTORIZADO" as const };

  if (session.user.role === "DIRETOR_ADMIN") {
    return { session, level: "ADMIN" as const, error: null };
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { status: true, deliveryAccess: true },
  });
  if (!user || user.status !== "ATIVO" || !user.deliveryAccess) {
    return { session: null, level: null, error: "ACESSO_NAO_AUTORIZADO" as const };
  }
  return { session, level: user.deliveryAccess, error: null };
}

/**
 * Acesso ao módulo Encomendas (mesma sessão do Delivery): Diretor/Admin sempre; funcionário só com User.ordersAccess.
 * Confere no BANCO a cada uso, então liberar ou tirar o acesso vale na hora. Estoque não dá acesso aqui.
 */
export async function requireEncomendas() {
  const session = await getServerSession(authOptions);
  if (!encomendasAtivo()) return { session: null, level: null, error: "ACESSO_NAO_AUTORIZADO" as const };
  if (!session) return { session: null, level: null, error: "ACESSO_NAO_AUTORIZADO" as const };
  if (session.user.role === "DIRETOR_ADMIN") return { session, level: "ADMIN" as const, error: null, trocarSenha: false, especial: true };
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { status: true, ordersAccess: true, mustChangePassword: true, ordersSpecial: true } });
  if (!user || user.status !== "ATIVO" || !user.ordersAccess) return { session: null, level: null, error: "ACESSO_NAO_AUTORIZADO" as const };
  // Senha temporária: só deixa trocar a senha até ela ser trocada (as telas levam a pessoa pra lá).
  return { session, level: user.ordersAccess, error: null, trocarSenha: user.mustChangePassword, especial: user.ordersSpecial };
}
