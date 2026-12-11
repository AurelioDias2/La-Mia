import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { localPadrao, registrarEntrada, registrarSaida, saldoDoItem } from "../lib/estoque-core";
import { criarItem } from "../lib/estoque-itens";
import { D } from "../lib/estoque-unidades";
import { listarNotificacoes } from "../lib/estoque-notificacoes";
import { salvarFornecedor, criarPedido } from "../lib/estoque-compras";
import { criarCotacao } from "../lib/estoque-cotacoes";

const sessao = vi.hoisted(() => ({ nivel: "OPERADOR" as "OPERADOR" | "PRODUCAO" | "GESTOR" | "ADMIN", userId: "u-teste" }));
vi.mock("@/lib/estoque-permissoes", async (orig) => {
  const real = await orig<typeof import("../lib/estoque-permissoes")>();
  return { ...real, requireEstoque: async () => ({ session: { user: { id: sessao.userId, name: "Teste", role: "FUNCIONARIO" } }, nivel: sessao.nivel, error: null }) };
});
const chamar = async (rota: { POST?: Function; GET?: Function }, metodo: "POST" | "GET", corpo?: unknown, params: Record<string, string> = {}, query = "") => {
  const req = new Request(`http://localhost/api/estoque/x${query}`, { method: metodo, headers: { "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });
  const res: Response = await rota[metodo]!(req, { params });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const T = <R,>(fn: (t: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<R>) => prisma.$transaction(fn);

describe("estoque — solicitações (excluir / adicionar com motivo)", () => {
  beforeEach(async () => { await resetDb(); sessao.nivel = "OPERADOR"; });

  it("operador pede com motivo; nada é excluído até a Administração aprovar; recusar exige motivo", async () => {
    const adm = await criarDiretor();
    const item = await criarItem(prisma, { userId: adm.id, name: "Cadastro errado", type: "INGREDIENTE", unit: "KG" });
    const rota = await import("../app/api/estoque/solicitacoes/route");
    const acao = await import("../app/api/estoque/solicitacoes/[id]/route");
    sessao.userId = adm.id;

    expect((await chamar(rota, "POST", { kind: "EXCLUIR_ITEM", targetId: item.id, reason: "x" })).status).toBe(400); // motivo curto demais
    const r = await chamar(rota, "POST", { kind: "EXCLUIR_ITEM", targetId: item.id, reason: "Cadastrado em duplicidade" });
    expect(r.status).toBe(200);
    expect(r.body.executado).toBe(false);
    expect(await prisma.stockItem.count({ where: { id: item.id } })).toBe(1); // continua lá
    expect((await chamar(rota, "POST", { kind: "EXCLUIR_ITEM", targetId: item.id, reason: "De novo" })).body.error).toBe("JA_SOLICITADO");

    // operador não aprova nem recusa
    expect((await chamar(acao, "POST", { acao: "resolver", aprovar: true }, { id: r.body.id })).status).toBe(403);
    expect(await prisma.stockItem.count({ where: { id: item.id } })).toBe(1);

    sessao.nivel = "ADMIN";
    expect((await chamar(acao, "POST", { acao: "resolver", aprovar: false }, { id: r.body.id })).status).toBe(409); // recusar sem motivo
    const ok = await chamar(acao, "POST", { acao: "resolver", aprovar: true }, { id: r.body.id });
    expect(ok.status).toBe(200);
    expect(ok.body.resultado).toMatch(/excluído de vez/);
    expect(await prisma.stockItem.count({ where: { id: item.id } })).toBe(0);
    expect((await prisma.stockRequest.findUniqueOrThrow({ where: { id: r.body.id } })).status).toBe("APROVADA");
    expect((await chamar(acao, "POST", { acao: "resolver", aprovar: true }, { id: r.body.id })).body.error).toBe("JA_RESOLVIDA");
  });

  it("Administração exclui na hora (fica registrado); Gestor ainda precisa pedir para excluir", async () => {
    const adm = await criarDiretor();
    sessao.userId = adm.id;
    const item = await criarItem(prisma, { userId: adm.id, name: "Sobrou", type: "INGREDIENTE", unit: "UN" });
    const rota = await import("../app/api/estoque/solicitacoes/route");
    sessao.nivel = "GESTOR";
    expect((await chamar(rota, "POST", { kind: "EXCLUIR_ITEM", targetId: item.id, reason: "Não usamos mais" })).body.executado).toBe(false);
    sessao.nivel = "ADMIN";
    await prisma.stockRequest.deleteMany();
    const r = await chamar(rota, "POST", { kind: "EXCLUIR_ITEM", targetId: item.id, reason: "Não usamos mais" });
    expect(r.body.executado).toBe(true);
    expect(await prisma.stockItem.count()).toBe(0);
    expect(await prisma.stockRequest.count({ where: { status: "APROVADA", kind: "EXCLUIR_ITEM" } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "ESTOQUE_ITEM_EXCLUIDO" } })).toBe(1);
  });

  it("produto com histórico é DESATIVADO (nunca perde o histórico); com saldo, a exclusão é recusada", async () => {
    const adm = await criarDiretor();
    const item = await criarItem(prisma, { userId: adm.id, name: "Farinha", type: "INGREDIENTE", unit: "KG" });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: item.id, quantity: D(5) }] }));
    const { solicitar } = await import("../lib/estoque-solicitacoes");
    await expect(T((t) => solicitar(t, { userId: adm.id, nivel: "ADMIN", kind: "EXCLUIR_ITEM", targetId: item.id, reason: "teste" }))).rejects.toMatchObject({ codigo: "TEM_SALDO" });
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: item.id, quantity: D(5) }] }));
    const r = await T((t) => solicitar(t, { userId: adm.id, nivel: "ADMIN", kind: "EXCLUIR_ITEM", targetId: item.id, reason: "Zerado e fora de linha" }));
    expect(r.resultado).toMatch(/DESATIVADO/);
    const dep = await prisma.stockItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(dep.active).toBe(false);
    expect(await prisma.stockMovement.count({ where: { itemId: item.id } })).toBe(2); // histórico intacto
  });

  it("local: padrão não sai; com saldo não sai; usado vira inativo; nunca usado é apagado", async () => {
    const adm = await criarDiretor();
    const padrao = await localPadrao(prisma);
    const loja = await prisma.stockLocation.create({ data: { name: "Loja" } });
    const vazio = await prisma.stockLocation.create({ data: { name: "Vazio" } });
    const item = await criarItem(prisma, { userId: adm.id, name: "Leite", type: "INGREDIENTE", unit: "L" });
    await T((t) => registrarEntrada(t, { userId: adm.id, locationId: loja.id, linhas: [{ itemId: item.id, quantity: D(3) }] }));
    const { solicitar } = await import("../lib/estoque-solicitacoes");
    const del = (id: string) => T((t) => solicitar(t, { userId: adm.id, nivel: "ADMIN", kind: "EXCLUIR_LOCAL", targetId: id, reason: "teste" }));
    await expect(del(padrao.id)).rejects.toMatchObject({ codigo: "LOCAL_PADRAO" });
    await expect(del(loja.id)).rejects.toMatchObject({ codigo: "TEM_SALDO" });
    await T((t) => registrarSaida(t, { userId: adm.id, locationId: loja.id, reason: "USO_AVULSO", linhas: [{ itemId: item.id, quantity: D(3) }] }));
    expect((await del(loja.id)).resultado).toMatch(/DESATIVADO/);
    expect((await prisma.stockLocation.findUniqueOrThrow({ where: { id: loja.id } })).active).toBe(false);
    expect((await del(vazio.id)).resultado).toMatch(/excluído de vez/);
    expect(await prisma.stockLocation.count({ where: { id: vazio.id } })).toBe(0);
  });

  it("fornecedor, pedido, cotação: regras de exclusão", async () => {
    const adm = await criarDiretor();
    const { solicitar } = await import("../lib/estoque-solicitacoes");
    const item = await criarItem(prisma, { userId: adm.id, name: "Açúcar", type: "INGREDIENTE", unit: "KG" });
    const usado = await T((t) => salvarFornecedor(t, { userId: adm.id, name: "Atacado" }));
    const livre = await T((t) => salvarFornecedor(t, { userId: adm.id, name: "Livre" }));
    const pedido = await T((t) => criarPedido(t, { userId: adm.id, supplierId: usado.id, linhas: [{ itemId: item.id, quantity: D(2) }] as never }));
    const del = (kind: never, id: string) => T((t) => solicitar(t, { userId: adm.id, nivel: "ADMIN", kind, targetId: id, reason: "teste" }));
    expect((await del("EXCLUIR_FORNECEDOR" as never, usado.id)).resultado).toMatch(/DESATIVADO/); // tem pedido
    expect((await del("EXCLUIR_FORNECEDOR" as never, livre.id)).resultado).toMatch(/excluído de vez/);
    expect((await del("EXCLUIR_PEDIDO" as never, pedido.id)).resultado).toMatch(/foi excluído/); // rascunho
    expect(await prisma.stockPurchaseOrder.count()).toBe(0);
    const cot = await T((t) => criarCotacao(t, { userId: adm.id, title: "Teste", itens: [{ itemId: item.id, quantity: D(1) }] as never }));
    expect((await del("EXCLUIR_COTACAO" as never, cot.id)).resultado).toMatch(/excluída/);
  });

  it("adicionar: operador pede (nada é criado); Gestor cria na hora; aprovação cria; nome repetido é recusado", async () => {
    const adm = await criarDiretor();
    sessao.userId = adm.id;
    const rota = await import("../app/api/estoque/solicitacoes/route");
    const acao = await import("../app/api/estoque/solicitacoes/[id]/route");
    const p = await chamar(rota, "POST", { kind: "ADICIONAR_LOCAL", payload: { name: "Câmara fria" }, reason: "Chegou uma câmara nova" });
    expect(p.body.executado).toBe(false);
    expect(await prisma.stockLocation.count({ where: { name: "Câmara fria" } })).toBe(0);
    sessao.nivel = "ADMIN";
    expect((await chamar(acao, "POST", { acao: "resolver", aprovar: true }, { id: p.body.id })).status).toBe(200);
    expect(await prisma.stockLocation.count({ where: { name: "Câmara fria" } })).toBe(1);
    sessao.nivel = "GESTOR";
    const f = await chamar(rota, "POST", { kind: "ADICIONAR_FORNECEDOR", payload: { name: "Doces & Cia", phone: "98999990000" }, reason: "Novo fornecedor" });
    expect(f.body.executado).toBe(true);
    expect(await prisma.stockSupplier.count({ where: { name: "Doces & Cia" } })).toBe(1);
    expect((await chamar(rota, "POST", { kind: "ADICIONAR_LOCAL", payload: { name: "Câmara fria" }, reason: "repetido" })).body.error).toBe("LOCAL_REPETIDO");
  });

  it("cada um só vê os seus pedidos; quem pediu pode cancelar; avisos chegam para a Administração e para quem pediu", async () => {
    const adm = await criarDiretor();
    const outro = await prisma.user.create({ data: { username: "func1", passwordHash: "x", role: "FUNCIONARIO", stockAccess: "OPERADOR" } });
    const rota = await import("../app/api/estoque/solicitacoes/route");
    const acao = await import("../app/api/estoque/solicitacoes/[id]/route");
    const item = await criarItem(prisma, { userId: adm.id, name: "Granulado", type: "INGREDIENTE", unit: "KG" });
    sessao.userId = outro.id; sessao.nivel = "OPERADOR";
    const a = await chamar(rota, "POST", { kind: "EXCLUIR_ITEM", targetId: item.id, reason: "Não existe mais" });
    sessao.userId = "outra-pessoa";
    expect((await chamar(rota, "GET")).body.solicitacoes).toHaveLength(0);
    expect((await chamar(acao, "POST", { acao: "cancelar" }, { id: a.body.id })).status).toBe(409); // não é dela
    sessao.userId = adm.id; sessao.nivel = "ADMIN";
    expect((await chamar(rota, "GET")).body.solicitacoes).toHaveLength(1);
    const nAdm = await listarNotificacoes(prisma, { userId: adm.id, gestor: true, admin: true });
    expect(nAdm.notificacoes.some((n) => n.key === `SOL:${a.body.id}`)).toBe(true);
    await chamar(acao, "POST", { acao: "resolver", aprovar: false, nota: "Ainda usamos" }, { id: a.body.id });
    const nOp = await listarNotificacoes(prisma, { userId: outro.id, gestor: false });
    expect(nOp.notificacoes.find((n) => n.key === `SOLRES:${a.body.id}`)?.texto).toBe("Ainda usamos");
    // cancelar o próprio pedido enquanto pendente
    sessao.userId = outro.id; sessao.nivel = "OPERADOR";
    const b = await chamar(rota, "POST", { kind: "OUTRO", reason: "Preciso de acesso à Loja" });
    expect((await chamar(acao, "POST", { acao: "cancelar" }, { id: b.body.id })).status).toBe(200);
    expect((await prisma.stockRequest.findUniqueOrThrow({ where: { id: b.body.id } })).status).toBe("CANCELADA");
  });

  it("nota efetivada, contagem aplicada, transferência movimentada e perda efetivada NÃO podem ser excluídas", async () => {
    const adm = await criarDiretor();
    const { solicitar } = await import("../lib/estoque-solicitacoes");
    const central = await localPadrao(prisma);
    const loja = await prisma.stockLocation.create({ data: { name: "Loja" } });
    const item = await criarItem(prisma, { userId: adm.id, name: "Cacau", type: "INGREDIENTE", unit: "KG" });
    const nota = await prisma.stockInvoice.create({ data: { kind: "MANUAL", status: "EFETIVADA", createdById: adm.id } });
    const cont = await prisma.stockCount.create({ data: { locationId: central.id, status: "APLICADA" } });
    const trf = await prisma.stockTransfer.create({ data: { fromLocationId: central.id, toLocationId: loja.id, status: "RECEBIDA", requestedById: adm.id } });
    const perda = await prisma.stockLoss.create({ data: { itemId: item.id, locationId: central.id, quantity: D(1), reason: "QUEDA", status: "EFETIVADA", createdById: adm.id, operationalDate: new Date() } });
    const del = (kind: never, id: string) => T((t) => solicitar(t, { userId: adm.id, nivel: "ADMIN", kind, targetId: id, reason: "teste" }));
    await expect(del("EXCLUIR_NOTA" as never, nota.id)).rejects.toMatchObject({ codigo: "NOTA_EFETIVADA" });
    await expect(del("EXCLUIR_INVENTARIO" as never, cont.id)).rejects.toMatchObject({ codigo: "CONTAGEM_APLICADA" });
    await expect(del("EXCLUIR_TRANSFERENCIA" as never, trf.id)).rejects.toMatchObject({ codigo: "TRANSFERENCIA_MOVIMENTOU" });
    await expect(del("EXCLUIR_PERDA" as never, perda.id)).rejects.toMatchObject({ codigo: "PERDA_EFETIVADA" });
    // …mas as que não mexeram no estoque saem
    const n2 = await prisma.stockInvoice.create({ data: { kind: "MANUAL", status: "RASCUNHO", createdById: adm.id } });
    const t2 = await prisma.stockTransfer.create({ data: { fromLocationId: central.id, toLocationId: loja.id, status: "SOLICITADA", requestedById: adm.id } });
    expect((await del("EXCLUIR_NOTA" as never, n2.id)).resultado).toMatch(/excluída/);
    expect((await del("EXCLUIR_TRANSFERENCIA" as never, t2.id)).resultado).toMatch(/excluída/);
    expect(await prisma.stockInvoice.count()).toBe(1);
  });
  it("Administração sem travas: exclui de vez mesmo com saldo e histórico; ou só desativa; receita bloqueia (e explica)", async () => {
    const adm = await criarDiretor();
    const { solicitar, previaExclusaoItem } = await import("../lib/estoque-solicitacoes");
    const central = await localPadrao(prisma);
    const item = await criarItem(prisma, { userId: adm.id, name: "Errado", type: "INGREDIENTE", unit: "KG" });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: item.id, quantity: D(8) }] }));
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: item.id, quantity: D(1) }] }));
    const prev = await previaExclusaoItem(prisma, item.id);
    expect(prev.saldo).toBe("7");
    expect(prev.historico).toMatch(/2 movimentações/);
    // só desativar: saldo e histórico ficam
    const d = await T((t) => solicitar(t, { userId: adm.id, nivel: "ADMIN", kind: "EXCLUIR_ITEM", targetId: item.id, payload: { modo: "DESATIVAR" }, reason: "teste" }));
    expect(d.resultado).toMatch(/DESATIVADO/);
    expect(await prisma.stockMovement.count({ where: { itemId: item.id } })).toBe(2);
    // excluir de vez: apaga tudo, inclusive o saldo
    const e = await T((t) => solicitar(t, { userId: adm.id, nivel: "ADMIN", kind: "EXCLUIR_ITEM", targetId: item.id, payload: { modo: "APAGAR_TUDO" }, reason: "cadastrei errado" }));
    expect(e.resultado).toMatch(/excluído de vez, junto com o histórico/);
    expect(await prisma.stockItem.count({ where: { id: item.id } })).toBe(0);
    expect(await prisma.stockMovement.count({ where: { locationId: central.id } })).toBe(0);
    // item dentro de receita: não apaga de vez e diz onde está
    const ing = await criarItem(prisma, { userId: adm.id, name: "Açúcar", type: "INGREDIENTE", unit: "KG" });
    const bolo = await criarItem(prisma, { userId: adm.id, name: "Bolo", type: "PRODUTO_FABRICADO", unit: "UN" });
    const { criarReceita } = await import("../lib/estoque-producao");
    await T((t) => criarReceita(t, { userId: adm.id, produtoId: bolo.id, nome: "Bolo simples", rendimento: D(1), linhas: [{ itemId: ing.id, quantity: D(1) }] as never }));
    await expect(T((t) => solicitar(t, { userId: adm.id, nivel: "ADMIN", kind: "EXCLUIR_ITEM", targetId: ing.id, payload: { modo: "APAGAR_TUDO" }, reason: "teste" }))).rejects.toMatchObject({ codigo: "EM_RECEITA" });
    expect(await prisma.stockItem.count({ where: { id: ing.id } })).toBe(1);
  });

  it("colaborador não consegue forçar 'excluir de vez' mandando o campo escondido", async () => {
    const adm = await criarDiretor();
    sessao.userId = adm.id; sessao.nivel = "OPERADOR";
    const item = await criarItem(prisma, { userId: adm.id, name: "Protegido", type: "INGREDIENTE", unit: "KG" });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: item.id, quantity: D(2) }] }));
    const rota = await import("../app/api/estoque/solicitacoes/route");
    const r = await chamar(rota, "POST", { kind: "EXCLUIR_ITEM", targetId: item.id, payload: { modo: "APAGAR_TUDO" }, reason: "tentando" });
    expect(r.body.executado).toBe(false);
    expect(await prisma.stockItem.count({ where: { id: item.id } })).toBe(1);
    expect((await prisma.stockRequest.findUniqueOrThrow({ where: { id: r.body.id } })).payload).toEqual({});
  });

  it("ajustar quantidade: só a Administração; lança a diferença (para menos ou para mais) e registra o motivo", async () => {
    const adm = await criarDiretor();
    sessao.userId = adm.id;
    const item = await criarItem(prisma, { userId: adm.id, name: "Cacau", type: "INGREDIENTE", unit: "KG" });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: item.id, quantity: D(10) }] }));
    const rota = await import("../app/api/estoque/itens/[id]/ajuste/route");
    sessao.nivel = "GESTOR";
    expect((await chamar(rota, "POST", { novaQuantidade: "4", motivo: "lancei a mais" }, { id: item.id })).status).toBe(403);
    sessao.nivel = "ADMIN";
    expect((await chamar(rota, "POST", { novaQuantidade: "4" }, { id: item.id })).status).toBe(400); // sem motivo
    const baixo = await chamar(rota, "POST", { novaQuantidade: "4", motivo: "lancei 10 em vez de 4" }, { id: item.id });
    expect(baixo.status).toBe(200);
    expect((await saldoDoItem(prisma, item.id)).fisico.toString()).toBe("4");
    expect((await chamar(rota, "POST", { novaQuantidade: "4", motivo: "de novo" }, { id: item.id })).body.error).toBe("SEM_DIFERENCA");
    expect((await chamar(rota, "POST", { novaQuantidade: "6,5", motivo: "faltou contar uma caixa" }, { id: item.id })).status).toBe(200);
    expect((await saldoDoItem(prisma, item.id)).fisico.toString()).toBe("6.5");
    expect(await prisma.stockMovement.count({ where: { itemId: item.id, reason: "AJUSTE_ADMIN" } })).toBe(2);
    expect(await prisma.auditLog.count({ where: { action: "ESTOQUE_QUANTIDADE_AJUSTADA" } })).toBe(2);
  });
});
