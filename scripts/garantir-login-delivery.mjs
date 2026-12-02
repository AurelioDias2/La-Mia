// Roda no deploy (antes do build). Cria o login do Delivery combinado com a Diretora, UMA vez,
// a partir de variáveis da Vercel — a senha nunca fica no repositório (que é público).
//   DELIVERY_LOGIN_HASH  = hash argon2id da senha (obrigatória, senão não faz nada)
//   DELIVERY_LOGIN_USER  = usuário (padrão "Delivery")
// Se o usuário já existir, não mexe em nada. Nunca derruba o deploy.
import { PrismaClient } from "@prisma/client";

const hash = process.env.DELIVERY_LOGIN_HASH;
const usuario = (process.env.DELIVERY_LOGIN_USER || "Delivery").trim();

if (!hash) {
  console.log("[login-delivery] sem DELIVERY_LOGIN_HASH: nada a fazer.");
  process.exit(0);
}

const prisma = new PrismaClient();
try {
  const existente = await prisma.user.findUnique({ where: { username: usuario } });
  if (existente) {
    console.log(`[login-delivery] "${usuario}" já existe: não alterado.`);
  } else {
    await prisma.user.create({ data: { username: usuario, passwordHash: hash, role: "FUNCIONARIO", status: "ATIVO", deliveryAccess: "OPERACIONAL" } });
    console.log(`[login-delivery] login "${usuario}" criado (operacional).`);
  }
} catch (e) {
  console.log("[login-delivery] não foi possível criar (o deploy continua):", e?.message ?? e);
} finally {
  await prisma.$disconnect();
}
