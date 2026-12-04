import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { dataOperacional, registrarEntrada, registrarSaida, saldoDoItem } from "../lib/estoque-core";
import { criarItem } from "../lib/estoque-itens";
import { D } from "../lib/estoque-unidades";
import { abrirContagem, aplicarContagem, contarItem, listarContagens, pedirRecontagem, revisarContagem } from "../lib/estoque-inventario";
import { gerarRelatorio } from "../lib/estoque-relatorios";
import { registrarPerda } from "../lib/estoque-perdas";

// Nível fixo pra provar que o SERVIDOR esconde o saldo na contagem cega, mesmo se a tela pedisse.
const sessao = vi.hoisted(() => ({ nivel: "OPERADOR" as "OPERADOR" | "PRODUCAO" | "GESTOR" | "ADMIN", userId: "u-teste" }));
vi.mock("@/lib/estoque-permissoes", async (orig) => {
  const real = await orig<typeof import("../lib/estoque-permissoes")>();
  return { ...real, requireEstoque: async () => ({ session: { user: { id: sessao.userId, name: "Teste", role: "FUNCIONARIO" } }, nivel: sessao.nivel, error: null }) };
});
const chamar = async (rota: { POST?: Function; GET?: Function }, metodo: "POST" | "GET", corpo?: unknown, params: Record<string, string> = {}) => {
  const req = new Request("http://localhost/api/estoque/x", { method: metodo, headers: { "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });
  const res: Response = await rota[metodo]!(req, { params });
  return { status: res.status, body: await res.json().catch(() => null) };
};

const T = <R,>(fn: (t: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<R>) => prisma.$transaction(fn);
const dia = (n: number) => new Date(dataOperacional().getTime() + n * 86400000);

async function cenario() {
  await resetDb();
  const adm = await criarDiretor();
  const a = await criarItem(prisma, { userId: adm.id, name: "Farinha", type: "INGREDIENTE", unit: "KG", category: "Secos", costCents: 400 });
  const b = await criarItem(prisma, { userId: adm.id, name: "Açúcar", type: "INGREDIENTE", unit: "KG", category: "Secos", costCents: 300 });
  const c = await criarItem(prisma, { userId: adm.id, name: "Cacau", type: "INGREDIENTE", unit: "KG", category: "Secos", costCents: 5000 });
  await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(10) }, { itemId: b.id, quantity: D(8) }, { itemId: c.id, quantity: D(2) }] }));
  return { adm, a, b, c };
}

describe("estoque P2/P3 — inventário cego, recontagem e rotativo", () => {
  beforeEach(() => { sessao.nivel = "OPERADOR"; });

  it("contagem cega: o servidor não manda saldo nem diferença pra quem conta; o Gestor vê tudo", async () => {
    const { adm, a } = await cenario();
    sessao.userId = adm.id;
    const lista = await import("../app/api/estoque/inventario/route");
    const det = await import("../app/api/estoque/inventario/[id]/route");
    const aberta = await chamar(lista, "POST", { category: "Secos", blind: true });
    expect(aberta.status).toBe(200);
    const id = aberta.body.id as string;

    const cont = await chamar(det, "POST", { acao: "contar", itemId: a.id, quantity: "9" }, { id });
    expect(cont.status).toBe(200);
    const visOp = (await chamar(det, "GET", undefined, { id })).body;
    expect(visOp.cega).toBe(true);
    expect(visOp.acuracia).toBeNull();
    expect(visOp.comDiferenca).toBeNull();
    for (const l of visOp.linhas) { expect(l.esperado).toBeNull(); expect(l.atual).toBeNull(); expect(l.diferenca).toBeNull(); }
    expect(visOp.linhas.find((l: { itemId: string }) => l.itemId === a.id).contado).toBe("9");
    expect(JSON.stringify(visOp)).not.toContain('"10"'); // o saldo do sistema não aparece em lugar nenhum
    expect((await chamar(lista, "GET")).body.contagens[0].acuracia).toBeNull();

    sessao.nivel = "GESTOR";
    const visG = (await chamar(det, "GET", undefined, { id })).body;
    expect(visG.linhas.find((l: { itemId: string }) => l.itemId === a.id)).toMatchObject({ esperado: "10", atual: "10", diferenca: "-1" });
    expect(visG.acuracia).toMatchObject({ contadas: 1, certas: 0 });
  });

  it("contagem cega: quem conta não recontar sozinho; Gestor pede recontagem, a primeira contagem fica guardada e a acurácia usa ela", async () => {
    const { adm, a, b } = await cenario();
    const c = await T((t) => abrirContagem(t, { userId: adm.id, category: "Secos", blind: true }));
    await T((t) => contarItem(t, { countId: c.id, itemId: a.id, quantity: D(9), userId: adm.id }));
    await T((t) => contarItem(t, { countId: c.id, itemId: b.id, quantity: D(8), userId: adm.id }));
    await expect(T((t) => contarItem(t, { countId: c.id, itemId: a.id, quantity: D(10), userId: adm.id, gestor: false }))).rejects.toThrow(/já foi contado/i);

    await T((t) => pedirRecontagem(t, { countId: c.id, userId: adm.id, itemIds: [a.id] }));
    // enquanto a recontagem não foi feita, não dá pra aprovar o ajuste
    await expect(T((t) => aplicarContagem(t, { countId: c.id, userId: adm.id, aprovar: [a.id] }))).rejects.toThrow(/recontagem pedida/i);
    const mid = await revisarContagem(prisma, c.id, { gestor: false });
    expect(mid.linhas.find((l) => l.itemId === a.id)).toMatchObject({ recontagemPedida: true, precisaRecontar: true, esperado: null });

    await T((t) => contarItem(t, { countId: c.id, itemId: a.id, quantity: D(10), userId: adm.id, gestor: false }));
    const rev = await revisarContagem(prisma, c.id);
    expect(rev.linhas.find((l) => l.itemId === a.id)).toMatchObject({ contado: "10", primeiraContagem: "9", diferenca: "0", recontagemPedida: false });
    // acurácia: a 1ª contagem da farinha errou (9 vs 10), a do açúcar bateu (8 vs 8) → 50%
    expect(rev.acuracia).toEqual({ contadas: 2, certas: 1, pct: 50 });
    const lista = await listarContagens(prisma);
    expect(lista[0]).toMatchObject({ cega: true, tipo: "GERAL", acuracia: 50 });
    await expect(T((t) => pedirRecontagem(t, { countId: c.id, userId: adm.id, itemIds: [] }))).rejects.toThrow();
  });

  it("não deixa pedir recontagem de item já ajustado e registra o ajuste da contagem cega", async () => {
    const { adm, a } = await cenario();
    const c = await T((t) => abrirContagem(t, { userId: adm.id, category: "Secos", blind: true }));
    await T((t) => contarItem(t, { countId: c.id, itemId: a.id, quantity: D(9), userId: adm.id }));
    await T((t) => aplicarContagem(t, { countId: c.id, userId: adm.id, aprovar: [a.id], encerrar: false }));
    expect((await saldoDoItem(prisma, a.id)).fisico.toString()).toBe("9");
    await expect(T((t) => pedirRecontagem(t, { countId: c.id, userId: adm.id, itemIds: [a.id] }))).rejects.toThrow(/já foi ajustado/i);
    expect((await prisma.stockMovement.findFirstOrThrow({ where: { kind: "AJUSTE_INVENTARIO" } })).note).toContain("(cega)");
  });

  it("contagem rotativa pega os itens que estão há mais tempo sem contagem; parcial só os escolhidos", async () => {
    const { adm, a, b, c } = await cenario();
    // Farinha e Açúcar foram contados; Cacau nunca → rotativa de 1 item começa pelo Cacau
    const antiga = await T((t) => abrirContagem(t, { userId: adm.id, kind: "PARCIAL", itemIds: [a.id, b.id] }));
    expect(await prisma.stockCountLine.count({ where: { countId: antiga.id } })).toBe(2);
    await T((t) => contarItem(t, { countId: antiga.id, itemId: a.id, quantity: D(10), userId: adm.id }));
    await T((t) => contarItem(t, { countId: antiga.id, itemId: b.id, quantity: D(8), userId: adm.id }));
    const rot = await T((t) => abrirContagem(t, { userId: adm.id, kind: "ROTATIVA", quantidade: 1 }));
    expect(rot.kind).toBe("ROTATIVA");
    expect((await prisma.stockCountLine.findMany({ where: { countId: rot.id } })).map((l) => l.itemId)).toEqual([c.id]);
    await T((t) => contarItem(t, { countId: rot.id, itemId: c.id, quantity: D(2), userId: adm.id }));
    await T((t) => prisma.stockCount.update({ where: { id: rot.id }, data: { status: "APLICADA" } }));
    // próxima rotativa: o Cacau acabou de ser contado, então vêm Farinha ou Açúcar (os mais antigos)
    const rot2 = await T((t) => abrirContagem(t, { userId: adm.id, kind: "ROTATIVA", quantidade: 2 }));
    const ids = (await prisma.stockCountLine.findMany({ where: { countId: rot2.id } })).map((l) => l.itemId);
    expect(ids).toHaveLength(2);
    expect(ids).not.toContain(c.id);
    // validações
    await expect(T((t) => abrirContagem(t, { userId: adm.id, kind: "PARCIAL" }))).rejects.toThrow(/escolha quais itens/i);
    await expect(T((t) => abrirContagem(t, { userId: adm.id, kind: "ROTATIVA", quantidade: 0 }))).rejects.toThrow(/1 a 200/);
  });
});

describe("estoque P2/P3 — relatórios novos", () => {
  beforeEach(() => { sessao.nivel = "OPERADOR"; });
  const tabela = (doc: Awaited<ReturnType<typeof gerarRelatorio>>, n = 0) => (doc.secoes.filter((s) => s.tipo === "tabela")[n] as { linhas: unknown[][] }).linhas;

  it("Curva ABC: classifica pelo valor consumido (Cacau é A), ignora perda e só o Gestor vê", async () => {
    const { adm, a, b, c } = await cenario();
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: a.id, quantity: D(2) }, { itemId: b.id, quantity: D(1) }, { itemId: c.id, quantity: D(1) }] }));
    const doc = await gerarRelatorio(prisma, "abc", { de: dia(-5), ate: dia(0) }, true);
    const linhas = tabela(doc);
    expect(linhas.map((l) => l[1])).toEqual(["Cacau", "Farinha", "Açúcar"]); // 5000, 800, 300
    expect(linhas[0][2]).toBe("A");
    expect(linhas[2][2]).toBe("C");
    const sem = await gerarRelatorio(prisma, "abc", {}, false);
    expect(JSON.stringify(sem)).toContain("só o Gestor");
    expect(JSON.stringify(sem)).not.toContain("5000");
  });

  it("Giro e cobertura usam só o consumo de verdade: dias que dura = disponível ÷ consumo por dia", async () => {
    const { adm, a } = await cenario();
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: a.id, quantity: D(3) }] }));
    const cob = await gerarRelatorio(prisma, "cobertura", {}, false);
    const linhaFarinha = tabela(cob).find((l) => l[0] === "Farinha")!;
    // sobrou 7; consumo 3 em 30 dias = 0,1/dia → 70 dias
    expect(linhaFarinha[3]).toBe("70");
    const semConsumo = tabela(cob).find((l) => l[0] === "Açúcar")!;
    expect(semConsumo[4]).toMatch(/sem consumo/i);
    expect(tabela(cob)[0][0]).toBe("Farinha"); // o que tem consumo vem antes de "sem consumo"
    const giro = await gerarRelatorio(prisma, "giro", { de: dia(-9), ate: dia(0) }, false);
    const g = tabela(giro).find((l) => l[0] === "Farinha")!;
    expect(String(g[3])).toContain("3"); // consumo no período
  });

  it("Acurácia do inventário lista as contagens e os itens que mais divergem", async () => {
    const { adm, a, b } = await cenario();
    const c = await T((t) => abrirContagem(t, { userId: adm.id, category: "Secos", blind: true }));
    await T((t) => contarItem(t, { countId: c.id, itemId: a.id, quantity: D(9), userId: adm.id }));
    await T((t) => contarItem(t, { countId: c.id, itemId: b.id, quantity: D(8), userId: adm.id }));
    await T((t) => prisma.stockCount.update({ where: { id: c.id }, data: { status: "EM_REVISAO" } }));
    const doc = await gerarRelatorio(prisma, "acuracidade", { de: dia(-3), ate: dia(1) }, false);
    const [porContagem, divergentes] = [tabela(doc, 0), tabela(doc, 1)];
    expect(porContagem[0]).toEqual([`#${c.number}`, expect.any(String), expect.any(String), "Geral", "Sim", 2, 1, "50%"]);
    expect(divergentes).toEqual([["Farinha", 1, 1]]);
  });

  it("Capital parado: valor por categoria e itens sem saída há 60+ dias; só Gestor", async () => {
    const { adm, a } = await cenario();
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: a.id, quantity: D(1) }] }));
    const doc = await gerarRelatorio(prisma, "capital", {}, true);
    const parados = tabela(doc, 0).map((l) => l[0]);
    expect(parados).toEqual(expect.arrayContaining(["Cacau", "Açúcar"])); // nunca saíram
    expect(parados).not.toContain("Farinha"); // saiu hoje
    expect(JSON.stringify(await gerarRelatorio(prisma, "capital", {}, false))).toContain("só o Gestor");
  });

  it("Perdas: soma por motivo e por item, sem as aguardando aprovação; operador não vê valores", async () => {
    const { adm, a } = await cenario();
    await T((t) => registrarPerda(t, { userId: adm.id, gestor: true, itemId: a.id, quantity: D(2), reason: "QUEDA" }));
    const comValor = await gerarRelatorio(prisma, "perdas", { de: dia(-2), ate: dia(0) }, true);
    expect(tabela(comValor, 0)).toEqual([["Queda", 1, { c: 800 }]]);
    const semValor = await gerarRelatorio(prisma, "perdas", { de: dia(-2), ate: dia(0) }, false);
    expect(tabela(semValor, 0)).toEqual([["Queda", 1]]);
    expect(tabela(semValor, 1)).toEqual([["Farinha", "2 kg", 1]]);
  });
});
