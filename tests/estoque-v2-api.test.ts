import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { criarItem } from "../lib/estoque-itens";
import { registrarEntrada, saldoDoItem } from "../lib/estoque-core";
import { D } from "../lib/estoque-unidades";

const sessao = vi.hoisted(() => ({ nivel: "OPERADOR" as "OPERADOR" | "PRODUCAO" | "GESTOR" | "ADMIN", userId: "u-teste" }));
vi.mock("@/lib/estoque-permissoes", async (orig) => {
  const real = await orig<typeof import("../lib/estoque-permissoes")>();
  return { ...real, requireEstoque: async () => ({ session: { user: { id: sessao.userId, name: "Teste", role: "FUNCIONARIO" } }, nivel: sessao.nivel, error: null }) };
});

type Rota = Record<string, Function>;
const chamar = async (rota: Rota, metodo: string, corpo?: unknown, params: Record<string, string> = {}, query = "") => {
  const req = new Request(`http://localhost/api/estoque/x${query}`, { method: metodo, headers: { "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });
  const res: Response = await rota[metodo](req, { params });
  return { status: res.status, body: await res.json().catch(() => null) };
};

describe("estoque v2 — rotas e permissões no servidor", () => {
  beforeEach(async () => { await resetDb(); sessao.nivel = "OPERADOR"; });

  it("operador registra perda e pede correção, mas não aprova, não vê painel, não exporta nem altera configuração", async () => {
    const adm = await criarDiretor();
    sessao.userId = adm.id;
    const item = await criarItem(prisma, { userId: adm.id, name: "Chocolate", type: "INGREDIENTE", unit: "KG", costCents: 8000 });
    await prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: item.id, quantity: D(10), costCents: 8000 }] }));
    const perdas = (await import("../app/api/estoque/perdas/route")) as unknown as Rota;
    const perdaId = (await import("../app/api/estoque/perdas/[id]/route")) as unknown as Rota;
    const correcoes = (await import("../app/api/estoque/correcoes/route")) as unknown as Rota;
    const correcaoId = (await import("../app/api/estoque/correcoes/[id]/route")) as unknown as Rota;
    const painel = (await import("../app/api/estoque/painel/route")) as unknown as Rota;
    const config = (await import("../app/api/estoque/config/route")) as unknown as Rota;
    const relat = (await import("../app/api/estoque/relatorios/route")) as unknown as Rota;
    const saida = (await import("../app/api/estoque/saida/route")) as unknown as Rota;

    const p = await chamar(perdas, "POST", { chave: "perda-0001", itemId: item.id, quantity: "2", reason: "QUEDA" }); // R$ 160 > R$ 100
    expect(p.status).toBe(200);
    expect(p.body.status).toBe("PENDENTE");
    expect((await saldoDoItem(prisma, item.id)).fisico.toString()).toBe("10");
    expect((await chamar(perdaId, "POST", { aprovar: true }, { id: p.body.id })).status).toBe(403);
    expect((await chamar(painel, "GET")).status).toBe(403);
    expect((await chamar(config, "PUT", { fechamentoHora: "17:00" })).status).toBe(403);
    expect((await chamar(config, "GET")).status).toBe(200);
    expect((await chamar(relat, "GET", undefined, {}, "?id=itens&formato=csv")).status).toBe(409);
    expect((await chamar(relat, "GET", undefined, {}, "?id=itens")).status).toBe(200); // na tela pode

    const s = await chamar(saida, "POST", { chave: "saida-0001", reason: "DEGUSTACAO", linhas: [{ itemId: item.id, quantity: "1" }] });
    expect(s.status).toBe(200);
    const mov = await prisma.stockMovement.findFirstOrThrow({ where: { itemId: item.id, kind: "SAIDA" } });
    const c = await chamar(correcoes, "POST", { movementId: mov.id, correctQty: "0,5", reason: "Era meio quilo" });
    expect(c.status).toBe(200);
    expect((await chamar(correcaoId, "POST", { aprovar: true }, { id: c.body.id })).status).toBe(403);

    sessao.nivel = "GESTOR";
    expect((await chamar(perdaId, "POST", { aprovar: true }, { id: p.body.id })).status).toBe(200);
    expect((await saldoDoItem(prisma, item.id)).fisico.toString()).toBe("7");
    expect((await chamar(correcaoId, "POST", { aprovar: true }, { id: c.body.id })).status).toBe(200);
    expect((await saldoDoItem(prisma, item.id)).fisico.toString()).toBe("7.5");
    expect((await chamar(painel, "GET")).status).toBe(200);
    expect((await chamar(config, "PUT", { fechamentoHora: "17:00" })).status).toBe(403); // só Administração
    sessao.nivel = "ADMIN";
    expect((await chamar(config, "PUT", { fechamentoHora: "17:00" })).status).toBe(200);
    expect((await chamar(relat, "GET", undefined, {}, "?id=itens&formato=csv")).status).toBe(200);
  });
});
