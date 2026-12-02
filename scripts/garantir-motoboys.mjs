// Roda no deploy (antes do build). Cadastra os motoboys informados pela Diretora que ainda não existem,
// a partir da variável da Vercel DELIVERY_MOTOBOYS (nomes separados por ";"). Os nomes não ficam no repositório (público).
// Só o nome por enquanto; o resto (Pix, WhatsApp…) ela completa depois na tela Motoboys.
// Idempotente: quem já existe (ignorando maiúsculas/acentos) não é duplicado nem alterado. Nunca derruba o deploy.
import { PrismaClient } from "@prisma/client";

const lista = (process.env.DELIVERY_MOTOBOYS || "").split(";").map((n) => n.trim()).filter(Boolean);
if (lista.length === 0) {
  console.log("[motoboys] sem DELIVERY_MOTOBOYS: nada a fazer.");
  process.exit(0);
}

const normaliza = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const capitaliza = (t) => t.replace(/\s+/g, " ").trim().split(" ").map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");

const prisma = new PrismaClient();
try {
  const diretor = await prisma.user.findFirst({ where: { role: "DIRETOR_ADMIN" }, orderBy: { createdAt: "asc" } });
  if (!diretor) {
    console.log("[motoboys] sem usuário Diretor ainda: nada feito.");
  } else {
    const existentes = await prisma.motoboy.findMany({ select: { fullName: true, nickname: true } });
    const usados = new Set(existentes.flatMap((m) => [normaliza(m.fullName), m.nickname ? normaliza(m.nickname) : ""]).filter(Boolean));
    let criados = 0;
    for (const bruto of lista) {
      const nome = capitaliza(bruto);
      if (usados.has(normaliza(nome))) continue;
      const m = await prisma.motoboy.create({ data: { fullName: nome, modality: "FIXO", createdById: diretor.id } });
      await prisma.auditLog.create({ data: { actorId: diretor.id, action: "MOTOBOY_CREATED", targetType: "Motoboy", targetId: m.id, metadata: { origem: "cadastro inicial" } } });
      usados.add(normaliza(nome));
      criados++;
    }
    console.log(`[motoboys] ${criados} cadastrado(s); ${lista.length - criados} já existia(m).`);
  }
} catch (e) {
  console.log("[motoboys] não foi possível cadastrar (o deploy continua):", e?.message ?? e);
} finally {
  await prisma.$disconnect();
}
