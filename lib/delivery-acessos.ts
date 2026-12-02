import { randomBytes } from "crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { hashPassword } from "@/lib/password";
import { RegraDeliveryError } from "@/lib/delivery-errors";

type Tx = PrismaClient | Prisma.TransactionClient;

// Sem letras parecidas (i, l, o, 0, 1): a senha é passada pelo WhatsApp/papel e digitada no celular.
const ALFABETO = "abcdefghjkmnpqrstuvwxyz23456789";

export function gerarSenha(tamanho = 10): string {
  let s = "";
  while (s.length < tamanho) {
    // 248 = maior múltiplo de 31 abaixo de 256 (descarta o resto pra não enviesar o sorteio)
    for (const b of randomBytes(tamanho * 2)) if (b < 248 && s.length < tamanho) s += ALFABETO[b % ALFABETO.length];
  }
  return s;
}

const slug = (t: string) =>
  t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 20);

/** "delivery" / "delivery2"… ou "delivery.ana" quando a Administração dá um nome. */
async function proximoUsuario(tx: Tx, nome?: string | null) {
  const base = nome && slug(nome) ? `delivery.${slug(nome)}` : "delivery";
  for (let i = 1; i < 200; i++) {
    const candidato = i === 1 ? base : `${base}${i}`;
    if (!(await tx.user.findUnique({ where: { username: candidato } }))) return candidato;
  }
  throw new RegraDeliveryError("USUARIO_INDISPONIVEL", "Não foi possível criar um usuário livre.");
}

const soDeliveryPuro = { role: "FUNCIONARIO" as const, employee: null, deliveryAccess: { not: null } };

export async function listarAcessos(tx: Tx) {
  const us = await tx.user.findMany({ where: soDeliveryPuro, orderBy: { createdAt: "asc" }, select: { id: true, username: true, status: true, deliveryAccess: true, createdAt: true } });
  return us;
}

/**
 * Cria um login só do Delivery (sem ficha de funcionário).
 * Sem `usuario`/`senha`, o sistema inventa; a Administração também pode escolher os dois (senha com no mínimo 6 caracteres).
 * A senha só aparece agora — nunca fica guardada em texto.
 */
export async function criarAcessoDelivery(tx: Tx, p: { adminId: string; nome?: string | null; level: "OPERACIONAL" | "RESPONSAVEL"; usuario?: string | null; senha?: string | null }) {
  if (p.level !== "OPERACIONAL" && p.level !== "RESPONSAVEL") throw new RegraDeliveryError("NIVEL_INVALIDO", "Nível de acesso inválido.");
  const escolhido = p.usuario?.trim();
  if (escolhido && !/^[A-Za-z0-9._-]{3,30}$/.test(escolhido)) {
    throw new RegraDeliveryError("USUARIO_INVALIDO", "O usuário deve ter de 3 a 30 letras, números, ponto, traço ou sublinhado (sem espaços).");
  }
  if (escolhido && (await tx.user.findUnique({ where: { username: escolhido } }))) {
    throw new RegraDeliveryError("USUARIO_EM_USO", `O usuário "${escolhido}" já existe. Escolha outro.`);
  }
  if (p.senha && p.senha.length < 6) throw new RegraDeliveryError("SENHA_CURTA", "A senha precisa ter pelo menos 6 caracteres.");
  const username = escolhido || (await proximoUsuario(tx, p.nome));
  const senha = p.senha || gerarSenha();
  const u = await tx.user.create({
    data: { username, passwordHash: await hashPassword(senha), role: "FUNCIONARIO", status: "ATIVO", deliveryAccess: p.level },
  });
  await logAudit(tx, { actorId: p.adminId, action: "DELIVERY_LOGIN_CREATED", targetType: "User", targetId: u.id, metadata: { username, level: p.level } });
  return { id: u.id, username, senha, level: p.level };
}

async function acessoPuro(tx: Tx, id: string) {
  const u = await tx.user.findFirst({ where: { id, ...soDeliveryPuro } });
  if (!u) throw new RegraDeliveryError("NAO_ENCONTRADO", "Esse login não existe (ou é de um funcionário, que se gerencia na ficha dele).");
  return u;
}

export async function novaSenhaAcesso(tx: Tx, p: { adminId: string; userId: string }) {
  const u = await acessoPuro(tx, p.userId);
  const senha = gerarSenha();
  await tx.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(senha) } });
  await logAudit(tx, { actorId: p.adminId, action: "DELIVERY_LOGIN_PASSWORD_RESET", targetType: "User", targetId: u.id });
  return { username: u.username, senha };
}

export async function alterarAcesso(tx: Tx, p: { adminId: string; userId: string; status?: "ATIVO" | "INATIVO"; level?: "OPERACIONAL" | "RESPONSAVEL" }) {
  const u = await acessoPuro(tx, p.userId);
  const data: Prisma.UserUpdateInput = {};
  if (p.status) data.status = p.status;
  if (p.level) data.deliveryAccess = p.level;
  const up = await tx.user.update({ where: { id: u.id }, data, select: { id: true, username: true, status: true, deliveryAccess: true } });
  await logAudit(tx, { actorId: p.adminId, action: "DELIVERY_LOGIN_CHANGED", targetType: "User", targetId: u.id, metadata: { status: p.status, level: p.level } });
  return up;
}
