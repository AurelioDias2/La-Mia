import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { hashPassword } from "@/lib/password";
import { gerarSenha } from "@/lib/delivery-acessos";
import { erro } from "@/lib/estoque-core";

type Tx = PrismaClient | Prisma.TransactionClient;
type Nivel = "OPERADOR" | "PRODUCAO" | "GESTOR";
const slug = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 20);

/** Logins que a Administração pode dar acesso ao Estoque: todos que não são a Diretora (logins só-de-sistema e funcionários). */
export async function listarAcessosEstoque(tx: Tx) {
  const us = await tx.user.findMany({ where: { role: "FUNCIONARIO" }, orderBy: { createdAt: "asc" }, select: { id: true, username: true, status: true, stockAccess: true, deliveryAccess: true, employee: { select: { fullName: true } } } });
  return us.map((u) => ({ id: u.id, username: u.username, nome: u.employee?.fullName ?? null, status: u.status, stockAccess: u.stockAccess, temDelivery: !!u.deliveryAccess }));
}

export async function criarAcessoEstoque(tx: Tx, p: { adminId: string; nome?: string | null; level: Nivel; usuario?: string | null; senha?: string | null }) {
  const escolhido = p.usuario?.trim();
  if (escolhido && !/^[A-Za-z0-9._-]{3,30}$/.test(escolhido)) throw erro("USUARIO_INVALIDO", "O usuário deve ter de 3 a 30 letras, números, ponto, traço ou sublinhado (sem espaços).");
  if (escolhido && (await tx.user.findUnique({ where: { username: escolhido } }))) throw erro("USUARIO_EM_USO", `O usuário "${escolhido}" já existe. Escolha outro.`);
  if (p.senha && p.senha.length < 6) throw erro("SENHA_CURTA", "A senha precisa ter pelo menos 6 caracteres.");
  let username = escolhido ?? "";
  if (!username) {
    const base = p.nome && slug(p.nome) ? `estoque.${slug(p.nome)}` : "estoque";
    for (let i = 1; i < 200 && !username; i++) {
      const c = i === 1 ? base : `${base}${i}`;
      if (!(await tx.user.findUnique({ where: { username: c } }))) username = c;
    }
  }
  const senha = p.senha || gerarSenha();
  const u = await tx.user.create({ data: { username, passwordHash: await hashPassword(senha), role: "FUNCIONARIO", status: "ATIVO", stockAccess: p.level, mustChangePassword: true } });
  await logAudit(tx, { actorId: p.adminId, action: "ESTOQUE_LOGIN_CRIADO", targetType: "User", targetId: u.id, metadata: { username, level: p.level } });
  return { id: u.id, username, senha, level: p.level };
}

export async function alterarAcessoEstoque(tx: Tx, p: { adminId: string; userId: string; stockAccess?: Nivel | null; status?: "ATIVO" | "INATIVO"; novaSenha?: boolean }) {
  const u = await tx.user.findFirst({ where: { id: p.userId, role: "FUNCIONARIO" } });
  if (!u) throw erro("NAO_ENCONTRADO", "Esse login não existe.");
  const data: Prisma.UserUpdateInput = {};
  if (p.stockAccess !== undefined) data.stockAccess = p.stockAccess;
  // Só mexe no status de quem não tem outro módulo ativo (não derruba o acesso do Delivery sem querer).
  if (p.status && !u.deliveryAccess) data.status = p.status;
  let senha: string | undefined;
  if (p.novaSenha) { senha = gerarSenha(); data.passwordHash = await hashPassword(senha); data.mustChangePassword = true; }
  await tx.user.update({ where: { id: u.id }, data });
  await logAudit(tx, { actorId: p.adminId, action: "ESTOQUE_LOGIN_ALTERADO", targetType: "User", targetId: u.id, metadata: { stockAccess: p.stockAccess, status: p.status, novaSenha: !!p.novaSenha } });
  return { username: u.username, senha };
}
