import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { criarAcessoEstoque, alterarAcessoEstoque } from "../lib/estoque-acessos";
import { verifyPassword } from "../lib/password";
import { problemaNaSenha } from "../lib/senha-propria";

// A "sessão" é trocada por um usuário fixo: o que está em teste é a regra do servidor, não o login em si.
const sessao = vi.hoisted(() => ({ userId: "" }));
vi.mock("next-auth", async (orig) => ({ ...(await orig<typeof import("next-auth")>()), getServerSession: async () => (sessao.userId ? { user: { id: sessao.userId, name: "Teste", role: "FUNCIONARIO" } } : null) }));

const chamar = async (rota: { POST?: Function; GET?: Function }, metodo: "POST" | "GET", corpo?: unknown) => {
  const req = new Request("http://localhost/api/x", { method: metodo, headers: { "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });
  const res: Response = await rota[metodo]!(req, { params: {} });
  return { status: res.status, body: await res.json().catch(() => null) };
};

describe("senha temporária no Estoque", () => {
  beforeEach(async () => { await resetDb(); sessao.userId = ""; });

  it("login criado pela Administração entra com senha temporária: o Estoque fica travado até trocar; depois libera", async () => {
    const adm = await criarDiretor();
    const c = await prisma.$transaction((tx) => criarAcessoEstoque(tx, { adminId: adm.id, nome: "Leandra", level: "GESTOR", usuario: "leandra", senha: "12345678" }));
    const u = await prisma.user.findUniqueOrThrow({ where: { id: c.id } });
    expect(u.mustChangePassword).toBe(true);
    expect(u.stockAccess).toBe("GESTOR");
    expect(await verifyPassword(u.passwordHash, "12345678")).toBe(true);

    sessao.userId = u.id;
    const consulta = await import("../app/api/estoque/consulta/route");
    const travado = await chamar(consulta, "GET");
    expect(travado.status).toBe(403);
    expect(travado.body.error).toBe("TROCAR_SENHA");

    const minha = await import("../app/api/estoque/minha-senha/route");
    expect((await chamar(minha, "POST", { atual: "errada", nova: "SenhaNova#2026" })).body.error).toBe("SENHA_ATUAL_ERRADA");
    expect((await chamar(minha, "POST", { atual: "12345678", nova: "12345678" })).status).toBeGreaterThanOrEqual(400);
    expect((await chamar(minha, "POST", { atual: "12345678", nova: "123456789" })).body.error).toBe("SENHA_INVALIDA"); // óbvia
    expect((await chamar(minha, "POST", { atual: "12345678", nova: "curta" })).body.error).toBe("SENHA_INVALIDA");
    expect((await chamar(consulta, "GET")).status).toBe(403); // ainda travado: nada foi trocado

    expect((await chamar(minha, "POST", { atual: "12345678", nova: "Doce&Vita-2026" })).status).toBe(200);
    const depois = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(depois.mustChangePassword).toBe(false);
    expect(await verifyPassword(depois.passwordHash, "Doce&Vita-2026")).toBe(true);
    expect(await verifyPassword(depois.passwordHash, "12345678")).toBe(false);
    expect((await chamar(consulta, "GET")).status).toBe(200); // liberado
    expect(await prisma.auditLog.count({ where: { action: "SENHA_PROPRIA_ALTERADA", actorId: u.id } })).toBe(1);
  });

  it("nova senha gerada pela Administração também volta a ser temporária; sem login ou da Direção, a rota recusa", async () => {
    const adm = await criarDiretor();
    const c = await prisma.$transaction((tx) => criarAcessoEstoque(tx, { adminId: adm.id, nome: "Thiago", level: "GESTOR", usuario: "thiago", senha: "12345678" }));
    await prisma.user.update({ where: { id: c.id }, data: { mustChangePassword: false } });
    await prisma.$transaction((tx) => alterarAcessoEstoque(tx, { adminId: adm.id, userId: c.id, novaSenha: true }));
    expect((await prisma.user.findUniqueOrThrow({ where: { id: c.id } })).mustChangePassword).toBe(true);

    const minha = await import("../app/api/estoque/minha-senha/route");
    expect((await chamar(minha, "POST", { atual: "x", nova: "Doce&Vita-2026" })).status).toBe(401); // sem login
    sessao.userId = adm.id; // a Direção não troca por aqui
    expect((await chamar(minha, "POST", { atual: "x", nova: "Doce&Vita-2026" })).body.error).toBe("SO_FUNCIONARIO");
  });

  it("regras da senha nova", () => {
    expect(problemaNaSenha("a", "1234567")).toMatch(/8 caracteres/);
    expect(problemaNaSenha("12345678", "12345678")).toMatch(/diferente/);
    expect(problemaNaSenha("a", "11111111")).toMatch(/fácil demais/);
    expect(problemaNaSenha("a", "Doce&Vita-2026")).toBeNull();
  });
});
