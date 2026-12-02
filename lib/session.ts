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
