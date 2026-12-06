import type { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraEncomendaError } from "@/lib/enc-catalogo-db";
import { hashPassword } from "@/lib/password";

type Tx = PrismaClient | Prisma.TransactionClient;

/** Login novo só para as Encomendas, criado pela Administração com senha temporária: a pessoa é obrigada a trocar a senha no primeiro acesso. */
export async function criarAcessoEncomendas(tx: Tx, p: { adminId: string; usuario: string; senha: string; nivel: "OPERACIONAL" | "RESPONSAVEL"; especial?: boolean }) {
  const usuario = p.usuario.trim();
  if (!/^[A-Za-z0-9._-]{3,30}$/.test(usuario)) throw new RegraEncomendaError("USUARIO_INVALIDO", "O usuário deve ter de 3 a 30 letras, números, ponto, traço ou sublinhado (sem espaços).");
  if (p.senha.length < 6) throw new RegraEncomendaError("SENHA_CURTA", "A senha temporária precisa ter pelo menos 6 caracteres.");
  const existe = await tx.user.findFirst({ where: { username: { equals: usuario, mode: "insensitive" } }, select: { id: true } });
  if (existe) throw new RegraEncomendaError("USUARIO_EM_USO", `O usuário "${usuario}" já existe. Escolha outro ou libere o acesso dele na lista.`);
  const u = await tx.user.create({ data: { username: usuario, passwordHash: await hashPassword(p.senha), role: "FUNCIONARIO", status: "ATIVO", ordersAccess: p.nivel, ordersSpecial: p.especial === true, mustChangePassword: true } });
  await logAudit(tx, { actorId: p.adminId, action: "ENCOMENDAS_LOGIN_CRIADO", targetType: "User", targetId: u.id, metadata: { usuario, nivel: p.nivel, especial: p.especial === true } });
  return { id: u.id, usuario };
}
