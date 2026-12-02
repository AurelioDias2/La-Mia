import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { verifyPassword } from "../lib/password";
import { alterarAcesso, criarAcessoDelivery, gerarSenha, listarAcessos, novaSenhaAcesso } from "../lib/delivery-acessos";

describe("logins só do Delivery", () => {
  beforeEach(resetDb);

  it("cria usuário e senha que funcionam; a senha não fica guardada em texto", async () => {
    const adm = await criarDiretor();
    const a = await criarAcessoDelivery(prisma, { adminId: adm.id, level: "OPERACIONAL" });
    expect(a.username).toBe("delivery");
    expect(a.senha.length).toBeGreaterThanOrEqual(8);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
    expect(u).toMatchObject({ role: "FUNCIONARIO", status: "ATIVO", deliveryAccess: "OPERACIONAL" });
    expect(u.passwordHash).not.toContain(a.senha);
    expect(await verifyPassword(u.passwordHash, a.senha)).toBe(true);
    expect(await verifyPassword(u.passwordHash, "outra")).toBe(false);
  });

  it("nome vira usuário legível e nunca repete", async () => {
    const adm = await criarDiretor();
    const a1 = await criarAcessoDelivery(prisma, { adminId: adm.id, nome: "Ana Maria", level: "OPERACIONAL" });
    const a2 = await criarAcessoDelivery(prisma, { adminId: adm.id, nome: "Ana Maria", level: "RESPONSAVEL" });
    const a3 = await criarAcessoDelivery(prisma, { adminId: adm.id, level: "OPERACIONAL" });
    const a4 = await criarAcessoDelivery(prisma, { adminId: adm.id, level: "OPERACIONAL" });
    expect([a1.username, a2.username, a3.username, a4.username]).toEqual(["delivery.anamaria", "delivery.anamaria2", "delivery", "delivery2"]);
    expect((await listarAcessos(prisma)).length).toBe(4);
  });

  it("nova senha troca a antiga; desativar bloqueia; não mexe em login de funcionário nem do diretor", async () => {
    const adm = await criarDiretor();
    const a = await criarAcessoDelivery(prisma, { adminId: adm.id, level: "OPERACIONAL" });
    const n = await novaSenhaAcesso(prisma, { adminId: adm.id, userId: a.id });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
    expect(await verifyPassword(u.passwordHash, a.senha)).toBe(false);
    expect(await verifyPassword(u.passwordHash, n.senha)).toBe(true);

    const d = await alterarAcesso(prisma, { adminId: adm.id, userId: a.id, status: "INATIVO" });
    expect(d.status).toBe("INATIVO");
    expect(Object.keys(d)).not.toContain("passwordHash");

    await expect(novaSenhaAcesso(prisma, { adminId: adm.id, userId: adm.id })).rejects.toMatchObject({ codigo: "NAO_ENCONTRADO" });
    await expect(alterarAcesso(prisma, { adminId: adm.id, userId: adm.id, status: "INATIVO" })).rejects.toMatchObject({ codigo: "NAO_ENCONTRADO" });
  });

  it("Administração pode escolher usuário e senha; usuário repetido e senha curta são recusados", async () => {
    const adm = await criarDiretor();
    const a = await criarAcessoDelivery(prisma, { adminId: adm.id, level: "OPERACIONAL", usuario: "Teste.Login", senha: "senha-de-teste-9" });
    expect(a).toMatchObject({ username: "Teste.Login", senha: "senha-de-teste-9" });
    const u = await prisma.user.findUniqueOrThrow({ where: { username: "Teste.Login" } });
    expect(await verifyPassword(u.passwordHash, "senha-de-teste-9")).toBe(true);
    await expect(criarAcessoDelivery(prisma, { adminId: adm.id, level: "OPERACIONAL", usuario: "Teste.Login" })).rejects.toMatchObject({ codigo: "USUARIO_EM_USO" });
    await expect(criarAcessoDelivery(prisma, { adminId: adm.id, level: "OPERACIONAL", usuario: "Teste.Login2", senha: "123" })).rejects.toMatchObject({ codigo: "SENHA_CURTA" });
    await expect(criarAcessoDelivery(prisma, { adminId: adm.id, level: "OPERACIONAL", usuario: "com espaço" })).rejects.toMatchObject({ codigo: "USUARIO_INVALIDO" });
  });

  it("senhas geradas são diferentes e sem letras confusas", () => {
    const s = new Set(Array.from({ length: 50 }, () => gerarSenha()));
    expect(s.size).toBe(50);
    for (const x of s) expect(x).toMatch(/^[a-hj-km-np-z2-9]+$/);
  });
});
