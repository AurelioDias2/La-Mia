import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { hashPassword, verifyPassword } from "@/lib/password";
import { erro } from "@/lib/estoque-core";

const FRACAS = new Set(["12345678", "123456789", "1234567890", "87654321", "11111111", "00000000", "password", "senha123", "12341234", "abcd1234", "qwertyui"]);

/** Regras da senha nova: pelo menos 8 caracteres, diferente da atual e nada óbvio. Devolve a mensagem de erro ou null. */
export function problemaNaSenha(atual: string, nova: string): string | null {
  if (nova.length < 8) return "A senha nova precisa ter pelo menos 8 caracteres.";
  if (nova.length > 72) return "A senha nova é muito longa (máximo 72 caracteres).";
  if (nova === atual) return "A senha nova precisa ser diferente da atual.";
  if (FRACAS.has(nova.toLowerCase()) || /^(.)\1+$/.test(nova)) return "Essa senha é fácil demais de adivinhar. Escolha outra.";
  return null;
}

/** A própria pessoa troca a senha (confere a atual). Tira a marca de "senha temporária". Só para logins de funcionário. */
export async function trocarMinhaSenha(p: { userId: string; atual: string; nova: string }) {
  const u = await prisma.user.findUnique({ where: { id: p.userId }, select: { id: true, role: true, status: true, passwordHash: true } });
  if (!u || u.status !== "ATIVO") throw erro("NAO_ENCONTRADO", "Login não encontrado.");
  if (u.role !== "FUNCIONARIO") throw erro("SO_FUNCIONARIO", "A senha da Direção é trocada pela Administração do sistema, não por aqui.");
  if (!(await verifyPassword(u.passwordHash, p.atual))) throw erro("SENHA_ATUAL_ERRADA", "A senha atual não confere.");
  const problema = problemaNaSenha(p.atual, p.nova);
  if (problema) throw erro("SENHA_INVALIDA", problema);
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(p.nova), mustChangePassword: false } });
  await logAudit(prisma, { actorId: u.id, action: "SENHA_PROPRIA_ALTERADA", targetType: "User", targetId: u.id });
}
