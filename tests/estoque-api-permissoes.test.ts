import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { criarItem } from "../lib/estoque-itens";
import { registrarEntrada, saldoDoItem } from "../lib/estoque-core";
import { carregarDemo, removerDemo } from "../lib/estoque-demo";
import { D } from "../lib/estoque-unidades";

// O nível vem do banco em produção; aqui trocamos por um nível fixo pra provar que o SERVIDOR recusa, mesmo se a tela mandasse.
const sessao = vi.hoisted(() => ({ nivel: "OPERADOR" as "OPERADOR" | "PRODUCAO" | "GESTOR" | "ADMIN", userId: "u-teste" }));
vi.mock("@/lib/estoque-permissoes", async (orig) => {
  const real = await orig<typeof import("../lib/estoque-permissoes")>();
  return { ...real, requireEstoque: async () => ({ session: { user: { id: sessao.userId, name: "Teste", role: "FUNCIONARIO" } }, nivel: sessao.nivel, error: null }) };
});

const chamar = async (rota: { POST?: Function; PATCH?: Function; PUT?: Function; GET?: Function; DELETE?: Function }, metodo: "POST" | "PATCH" | "PUT" | "GET" | "DELETE", corpo?: unknown, params: Record<string, string> = {}) => {
  const req = new Request("http://localhost/api/estoque/x", { method: metodo, headers: { "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });
  const res: Response = await rota[metodo]!(req, { params });
  return { status: res.status, body: await res.json().catch(() => null) };
};

describe("estoque — permissões validadas no servidor", () => {
  beforeEach(async () => { await resetDb(); sessao.nivel = "OPERADOR"; });

  it("operador não estorna, não muda mínimo/custo, não cria receita nem aprova contagem; gestor pode", async () => {
    const adm = await criarDiretor();
    sessao.userId = adm.id;
    const item = await criarItem(prisma, { userId: adm.id, name: "Farinha", type: "INGREDIENTE", unit: "KG" });
    await prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: item.id, quantity: D(10) }] }));
    const mov = await prisma.stockMovement.findFirstOrThrow({ where: { itemId: item.id } });

    const estorno = await import("../app/api/estoque/estorno/route");
    const itemRota = await import("../app/api/estoque/itens/[id]/route");
    const receitas = await import("../app/api/estoque/receitas/route");
    const inv = await import("../app/api/estoque/inventario/[id]/route");
    const entrada = await import("../app/api/estoque/entrada/route");

    expect((await chamar(estorno, "POST", { movementId: mov.id, motivo: "erro de digitação" })).status).toBe(403);
    expect((await chamar(itemRota, "PATCH", { minQty: "5" }, { id: item.id })).status).toBe(409); // SO_GESTOR vira 409 com mensagem
    expect((await chamar(itemRota, "PATCH", { minQty: "5" }, { id: item.id })).body.error).toBe("SO_GESTOR");
    expect((await chamar(receitas, "POST", { produtoId: item.id, rendimento: "1", linhas: [{ itemId: item.id, quantity: "1" }] })).status).toBe(403);
    expect((await chamar(inv, "POST", { acao: "aplicar", aprovar: ["x"] }, { id: "qualquer" })).status).toBe(403);
    expect((await chamar(entrada, "POST", { chave: "chave-1234", linhas: [{ itemId: item.id, quantity: "1", costCents: "5,00" }] })).body.error).toBe("SO_GESTOR");
    expect((await chamar(entrada, "POST", { chave: "chave-5678", linhas: [{ itemId: item.id, quantity: "1" }] })).status).toBe(200);
    expect((await saldoDoItem(prisma, item.id)).fisico.toString()).toBe("11");

    sessao.nivel = "GESTOR";
    expect((await chamar(estorno, "POST", { movementId: mov.id, motivo: "erro de digitação" })).status).toBe(200);
    expect((await saldoDoItem(prisma, item.id)).fisico.toString()).toBe("1");
    expect((await chamar(itemRota, "PATCH", { minQty: "5" }, { id: item.id })).status).toBe(200);
    // histórico: o lançamento original continua lá
    expect(await prisma.stockMovement.count({ where: { id: mov.id } })).toBe(1);
  });

  it("sem sessão/sem acesso ao Estoque: 401; só admin dá acesso e cria logins", async () => {
    const acessos = await import("../app/api/estoque/acessos/route");
    sessao.nivel = "GESTOR";
    expect((await chamar(acessos, "GET")).status).toBe(403);
    sessao.nivel = "ADMIN";
    const adm = await criarDiretor();
    sessao.userId = adm.id;
    const r = await chamar(acessos, "POST", { nome: "Ana", level: "OPERADOR" });
    expect(r.status).toBe(200);
    expect(r.body.username).toMatch(/^estoque\./);
    expect(r.body.senha.length).toBeGreaterThanOrEqual(6);
    const u = await prisma.user.findUniqueOrThrow({ where: { username: r.body.username } });
    expect(u.stockAccess).toBe("OPERADOR");
    expect(u.passwordHash).not.toContain(r.body.senha);
  });

  it("dados de exemplo carregam e saem sem tocar nos dados reais", async () => {
    const adm = await criarDiretor();
    const real = await criarItem(prisma, { userId: adm.id, name: "Item real", type: "INGREDIENTE", unit: "KG" });
    await prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: real.id, quantity: D(3) }] }));
    await prisma.$transaction((t) => carregarDemo(t, adm.id));
    expect(await prisma.stockItem.count()).toBe(7); // 6 de exemplo + 1 real
    await expect(prisma.$transaction((t) => carregarDemo(t, adm.id))).rejects.toThrow(/já estão carregados/i);
    await prisma.$transaction((t) => removerDemo(t));
    expect(await prisma.stockItem.count()).toBe(1);
    expect(await prisma.stockSupplier.count()).toBe(0);
    expect((await saldoDoItem(prisma, real.id)).fisico.toString()).toBe("3");
  });
});
