import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { dataOperacional, localPadrao, registrarEntrada, registrarSaida, saldoDoItem } from "../lib/estoque-core";
import { criarItem } from "../lib/estoque-itens";
import { D } from "../lib/estoque-unidades";
import { cancelarTransferencia, enviarTransferencia, pedirTransferencia, receberTransferencia, recusarTransferencia, listarTransferencias } from "../lib/estoque-transferencias";
import { criarCotacao, criarCotacaoDaSugestao, escolherFornecedor, gerarPedidos, obterCotacao, registrarOferta, removerOferta } from "../lib/estoque-cotacoes";
import { criarPedido, enviarPedido, salvarFornecedor } from "../lib/estoque-compras";
import { gerarRelatorio } from "../lib/estoque-relatorios";
import { listarNotificacoes } from "../lib/estoque-notificacoes";

const sessao = vi.hoisted(() => ({ nivel: "OPERADOR" as "OPERADOR" | "PRODUCAO" | "GESTOR" | "ADMIN", userId: "u-teste" }));
vi.mock("@/lib/estoque-permissoes", async (orig) => {
  const real = await orig<typeof import("../lib/estoque-permissoes")>();
  return { ...real, requireEstoque: async () => ({ session: { user: { id: sessao.userId, name: "Teste", role: "FUNCIONARIO" } }, nivel: sessao.nivel, error: null }) };
});
const chamar = async (rota: { POST?: Function; GET?: Function; PUT?: Function }, metodo: "POST" | "GET" | "PUT", corpo?: unknown, params: Record<string, string> = {}) => {
  const req = new Request("http://localhost/api/estoque/x", { method: metodo, headers: { "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });
  const res: Response = await rota[metodo]!(req, { params });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const T = <R,>(fn: (t: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<R>) => prisma.$transaction(fn);
const dia = (n: number) => new Date(dataOperacional().getTime() + n * 86400000);

async function cenario() {
  await resetDb();
  const adm = await criarDiretor();
  const central = await localPadrao(prisma);
  const loja = await prisma.stockLocation.create({ data: { name: "Loja" } });
  const a = await criarItem(prisma, { userId: adm.id, name: "Chocolate", type: "INGREDIENTE", unit: "KG", trackLots: true, costCents: 5000 });
  const b = await criarItem(prisma, { userId: adm.id, name: "Farinha", type: "INGREDIENTE", unit: "KG", costCents: 400 });
  await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(5), lotCode: "L1", expiresAt: dia(20) }, { itemId: a.id, quantity: D(5), lotCode: "L2", expiresAt: dia(60) }, { itemId: b.id, quantity: D(10) }] }));
  return { adm, central, loja, a, b };
}

describe("estoque P3 — transferências com aprovação", () => {
  beforeEach(() => { sessao.nivel = "OPERADOR"; });

  it("fluxo completo: pedir não mexe no saldo; enviar tira da origem (FEFO); receber coloca no destino nos mesmos lotes", async () => {
    const { adm, central, loja, a } = await cenario();
    const t = await T((tx) => pedirTransferencia(tx, { userId: adm.id, fromLocationId: central.id, toLocationId: loja.id, linhas: [{ itemId: a.id, quantity: D(7) }] }));
    expect((await saldoDoItem(prisma, a.id, central.id)).fisico.toString()).toBe("10");
    await T((tx) => enviarTransferencia(tx, { id: t.id, userId: adm.id }));
    // 7 kg saem: 5 do L1 (vence antes) e 2 do L2
    expect((await saldoDoItem(prisma, a.id, central.id)).fisico.toString()).toBe("3");
    expect((await saldoDoItem(prisma, a.id, loja.id)).fisico.toString()).toBe("0"); // em trânsito
    await expect(T((tx) => enviarTransferencia(tx, { id: t.id, userId: adm.id }))).rejects.toThrow(/aguardando aprovação/i);
    const linha = (await listarTransferencias(prisma))[0].linhas[0];
    const r = await T((tx) => receberTransferencia(tx, { id: t.id, userId: adm.id, recebidos: [{ lineId: linha.id, quantity: D(7) }] }));
    expect(r.divergencia).toBe(false);
    expect((await saldoDoItem(prisma, a.id, loja.id)).fisico.toString()).toBe("7");
    expect((await saldoDoItem(prisma, a.id)).fisico.toString()).toBe("10"); // total não muda
    const lotesLoja = await prisma.stockMovement.groupBy({ by: ["lotId"], where: { itemId: a.id, locationId: loja.id }, _sum: { quantity: true } });
    expect(lotesLoja.map((g) => g._sum.quantity!.toString()).sort()).toEqual(["2", "5"]);
    expect((await prisma.stockTransfer.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("RECEBIDA");
  });

  it("recebimento com falta exige explicação; o que não chegou volta à origem e fica marcado como divergência", async () => {
    const { adm, central, loja, b } = await cenario();
    const t = await T((tx) => pedirTransferencia(tx, { userId: adm.id, fromLocationId: central.id, toLocationId: loja.id, linhas: [{ itemId: b.id, quantity: D(6) }] }));
    const lineId = (await prisma.stockTransferLine.findFirstOrThrow({ where: { transferId: t.id } })).id;
    await T((tx) => enviarTransferencia(tx, { id: t.id, userId: adm.id, ajustes: [{ lineId, quantity: D(5) }] }));
    expect((await saldoDoItem(prisma, b.id, central.id)).fisico.toString()).toBe("5");
    await expect(T((tx) => receberTransferencia(tx, { id: t.id, userId: adm.id, recebidos: [{ lineId, quantity: D(6) }] }))).rejects.toThrow(/mais do que foi enviado/i);
    await expect(T((tx) => receberTransferencia(tx, { id: t.id, userId: adm.id, recebidos: [{ lineId, quantity: D(4) }] }))).rejects.toThrow(/explique/i);
    const r = await T((tx) => receberTransferencia(tx, { id: t.id, userId: adm.id, recebidos: [{ lineId, quantity: D(4) }], note: "Caixa quebrada" }));
    expect(r.divergencia).toBe(true);
    expect((await saldoDoItem(prisma, b.id, loja.id)).fisico.toString()).toBe("4");
    expect((await saldoDoItem(prisma, b.id, central.id)).fisico.toString()).toBe("6"); // 5 + 1 que voltou
    expect((await saldoDoItem(prisma, b.id)).fisico.toString()).toBe("10"); // nada sumiu
    const notifs = (await listarNotificacoes(prisma, { userId: adm.id, gestor: true })).notificacoes;
    expect(notifs.some((n) => n.titulo.includes("chegou com diferença"))).toBe(true);
  });

  it("recusar e cancelar não mexem no saldo, só valem antes do envio; saldo insuficiente barra o envio", async () => {
    const { adm, central, loja, b } = await cenario();
    const t1 = await T((tx) => pedirTransferencia(tx, { userId: adm.id, fromLocationId: central.id, toLocationId: loja.id, linhas: [{ itemId: b.id, quantity: D(1) }] }));
    await expect(T((tx) => recusarTransferencia(tx, { id: t1.id, userId: adm.id, motivo: "" }))).rejects.toThrow(/motivo/i);
    await T((tx) => recusarTransferencia(tx, { id: t1.id, userId: adm.id, motivo: "Sem necessidade" }));
    await expect(T((tx) => cancelarTransferencia(tx, { id: t1.id, userId: adm.id, gestor: true }))).rejects.toThrow(/depois de enviada|enviada/i);
    const t2 = await T((tx) => pedirTransferencia(tx, { userId: adm.id, fromLocationId: central.id, toLocationId: loja.id, linhas: [{ itemId: b.id, quantity: D(50) }] }));
    await expect(T((tx) => enviarTransferencia(tx, { id: t2.id, userId: adm.id }))).rejects.toThrow(/saldo insuficiente/i);
    expect((await prisma.stockTransfer.findUniqueOrThrow({ where: { id: t2.id } })).status).toBe("SOLICITADA"); // tudo ou nada
    await expect(T((tx) => cancelarTransferencia(tx, { id: t2.id, userId: "outro-usuario", gestor: false }))).rejects.toThrow(/quem pediu/i);
    await T((tx) => cancelarTransferencia(tx, { id: t2.id, userId: adm.id, gestor: false }));
    expect((await saldoDoItem(prisma, b.id)).fisico.toString()).toBe("10");
    await expect(T((tx) => pedirTransferencia(tx, { userId: adm.id, fromLocationId: central.id, toLocationId: central.id, linhas: [{ itemId: b.id, quantity: D(1) }] }))).rejects.toThrow(/diferentes/i);
  });

  it("o servidor só deixa o Gestor aprovar/enviar e recusar; operador pede e recebe", async () => {
    const { adm, central, loja, b } = await cenario();
    sessao.userId = adm.id;
    const lista = await import("../app/api/estoque/transferencias/route");
    const acao = await import("../app/api/estoque/transferencias/[id]/route");
    const pedido = await chamar(lista, "POST", { fromLocationId: central.id, toLocationId: loja.id, linhas: [{ itemId: b.id, quantity: "2" }] });
    expect(pedido.status).toBe(200);
    expect((await chamar(acao, "POST", { acao: "enviar" }, { id: pedido.body.id })).status).toBe(403);
    expect((await chamar(acao, "POST", { acao: "recusar", motivo: "não" }, { id: pedido.body.id })).status).toBe(403);
    sessao.nivel = "GESTOR";
    expect((await chamar(acao, "POST", { acao: "enviar" }, { id: pedido.body.id })).status).toBe(200);
    sessao.nivel = "OPERADOR";
    const linha = (await prisma.stockTransferLine.findFirstOrThrow({ where: { transferId: pedido.body.id } })).id;
    expect((await chamar(acao, "POST", { acao: "receber", recebidos: [{ lineId: linha, quantity: "2" }] }, { id: pedido.body.id })).status).toBe(200);
    expect((await saldoDoItem(prisma, b.id, loja.id)).fisico.toString()).toBe("2");
  });
});

describe("estoque P3 — cotação comparativa", () => {
  beforeEach(() => { sessao.nivel = "OPERADOR"; });
  async function fornecedores(userId: string) {
    const f1 = await T((t) => salvarFornecedor(t, { userId, name: "Atacado Doce", leadTimeDays: 3 }));
    const f2 = await T((t) => salvarFornecedor(t, { userId, name: "Mercado Central", leadTimeDays: 1 }));
    return { f1, f2 };
  }

  it("compara por item, sugere o mais barato, deixa o Gestor trocar e gera um pedido por fornecedor", async () => {
    const { adm, a, b } = await cenario();
    const { f1, f2 } = await fornecedores(adm.id);
    const q = await T((t) => criarCotacao(t, { userId: adm.id, itens: [{ itemId: a.id, quantity: D(10) }, { itemId: b.id, quantity: D(20) }] }));
    await T((t) => registrarOferta(t, { quoteId: q.id, userId: adm.id, itemId: a.id, supplierId: f1.id, precoCents: 4800 }));
    await T((t) => registrarOferta(t, { quoteId: q.id, userId: adm.id, itemId: a.id, supplierId: f2.id, precoCents: 4500 }));
    await T((t) => registrarOferta(t, { quoteId: q.id, userId: adm.id, itemId: b.id, supplierId: f1.id, precoCents: 350 }));
    await T((t) => registrarOferta(t, { quoteId: q.id, userId: adm.id, itemId: b.id, supplierId: f2.id, precoCents: 380 }));
    let c = await obterCotacao(prisma, q.id);
    const ch = c.linhas.find((l) => l.itemId === a.id)!;
    expect(ch.melhorSupplierId).toBe(f2.id);
    expect(c.linhas.find((l) => l.itemId === b.id)!.escolhidoSupplierId).toBe(f1.id);
    // 10×45,00 + 20×3,50 = 450,00 + 70,00 = 520,00; referência: 10×50,00 + 20×4,00 = 580,00 → economia 60,00
    expect(c.resumo.totalEscolhidoCents).toBe(52000);
    expect(c.resumo.economiaCents).toBe(6000);
    expect(c.resumo.tudoNumFornecedor.map((x) => x.fornecedor)).toEqual(["Mercado Central", "Atacado Doce"]); // tudo num só: Mercado 45000+7600=52600; Atacado 48000+7000=55000 (do mais barato)
    // o Gestor escolhe outro fornecedor pro chocolate
    await T((t) => escolherFornecedor(t, { quoteId: q.id, itemId: a.id, supplierId: f1.id }));
    c = await obterCotacao(prisma, q.id);
    expect(c.linhas.find((l) => l.itemId === a.id)).toMatchObject({ escolhidoSupplierId: f1.id, escolhaManual: true });
    expect(c.resumo.totalEscolhidoCents).toBe(48000 + 7000);
    await T((t) => escolherFornecedor(t, { quoteId: q.id, itemId: a.id, supplierId: null })); // volta ao automático
    const r = await T((t) => gerarPedidos(t, { id: q.id, userId: adm.id }));
    expect(r.pedidos).toHaveLength(2); // Mercado Central (chocolate) e Atacado Doce (farinha)
    const pedidos = await prisma.stockPurchaseOrder.findMany({ include: { lines: true, supplier: true }, orderBy: { number: "asc" } });
    const ped = pedidos.find((p) => p.supplier.name === "Mercado Central")!;
    expect(ped.status).toBe("RASCUNHO");
    expect(ped.lines[0]).toMatchObject({ itemId: a.id, unitCostCents: 4500 });
    expect(ped.lines[0].orderedQty.toString()).toBe("10");
    expect((await prisma.stockQuote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("FECHADA");
    await expect(T((t) => registrarOferta(t, { quoteId: q.id, userId: adm.id, itemId: a.id, supplierId: f1.id, precoCents: 100 }))).rejects.toThrow(/encerrada/i);
    await T((t) => enviarPedido(t, { userId: adm.id, orderId: ped.id })); // o pedido gerado segue o fluxo normal de compras
  });

  it("não gera pedido com item sem preço, valida preço e fornecedor e a escolha só vale com oferta", async () => {
    const { adm, a, b } = await cenario();
    const { f1, f2 } = await fornecedores(adm.id);
    const q = await T((t) => criarCotacao(t, { userId: adm.id, itens: [{ itemId: a.id, quantity: D(1) }, { itemId: b.id, quantity: D(1) }] }));
    await T((t) => registrarOferta(t, { quoteId: q.id, userId: adm.id, itemId: a.id, supplierId: f1.id, precoCents: 5000 }));
    await expect(T((t) => gerarPedidos(t, { id: q.id, userId: adm.id }))).rejects.toThrow(/Falta preço para: Farinha/);
    await expect(T((t) => registrarOferta(t, { quoteId: q.id, userId: adm.id, itemId: b.id, supplierId: f1.id, precoCents: 0 }))).rejects.toThrow(/preço/i);
    await expect(T((t) => registrarOferta(t, { quoteId: q.id, userId: adm.id, itemId: b.id, supplierId: "nao-existe", precoCents: 100 }))).rejects.toThrow(/fornecedor/i);
    await expect(T((t) => escolherFornecedor(t, { quoteId: q.id, itemId: a.id, supplierId: f2.id }))).rejects.toThrow(/não passou preço/i);
    await T((t) => escolherFornecedor(t, { quoteId: q.id, itemId: a.id, supplierId: f1.id }));
    await T((t) => removerOferta(t, { quoteId: q.id, itemId: a.id, supplierId: f1.id })); // some a oferta e a escolha manual junto
    const c = await obterCotacao(prisma, q.id);
    expect(c.linhas.find((l) => l.itemId === a.id)).toMatchObject({ ofertas: [], escolhidoSupplierId: null });
    expect(c.resumo.semOferta).toBe(2);
    expect((await prisma.stockPurchaseOrder.count())).toBe(0); // tudo ou nada
  });

  it("cria cotação a partir do que o sistema sugere comprar e só o Gestor acessa as cotações", async () => {
    const { adm, b } = await cenario();
    await prisma.stockItem.update({ where: { id: b.id }, data: { minQty: D(30), targetQty: D(40) } });
    const q = await T((t) => criarCotacaoDaSugestao(t, { userId: adm.id }));
    const itens = await prisma.stockQuoteItem.findMany({ where: { quoteId: q.id } });
    expect(itens.map((i) => i.itemId)).toContain(b.id);
    sessao.userId = adm.id;
    const rota = await import("../app/api/estoque/cotacoes/route");
    expect((await chamar(rota, "GET")).status).toBe(403);
    sessao.nivel = "GESTOR";
    expect((await chamar(rota, "GET")).status).toBe(200);
  });
});

describe("estoque P3 — previsão de ruptura e compra", () => {
  beforeEach(() => { sessao.nivel = "OPERADOR"; });
  it("projeta quando acaba, desconta o que está a caminho e avisa quando o pedido chega tarde", async () => {
    const { adm, b } = await cenario();
    // consumo: 5 kg nos últimos dias → 5/30 por dia; sobraram 5 → 30 dias
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: b.id, quantity: D(5) }] }));
    const doc = await gerarRelatorio(prisma, "previsao", { diasValidade: 60 }, false);
    const linhas = (doc.secoes[0] as { linhas: unknown[][] }).linhas;
    const l = linhas.find((x) => x[0] === "Farinha")!;
    expect(l[3]).toBe("30"); // dias que dura
    expect(String(l[6])).toContain("5"); // comprar: 60 dias × 5/30 = 10, menos 5 disponíveis = 5
    expect(l[8]).toBe("Sem pedido a caminho");
    // pedido a caminho que só chega depois que acaba
    const f = await T((t) => salvarFornecedor(t, { userId: adm.id, name: "Atacado", leadTimeDays: 2 }));
    const o = await T((t) => criarPedido(t, { userId: adm.id, supplierId: f.id, expectedAt: new Date(dataOperacional().getTime() + 40 * 86400000).toISOString().slice(0, 10), linhas: [{ itemId: b.id, quantity: D(10) }] }));
    await T((t) => enviarPedido(t, { userId: adm.id, orderId: o.id }));
    const doc2 = await gerarRelatorio(prisma, "previsao", { diasValidade: 60 }, false);
    const l2 = (doc2.secoes[0] as { linhas: unknown[][] }).linhas.find((x) => x[0] === "Farinha")!;
    expect(l2[8]).toBe("Acaba antes do pedido chegar");
    expect(l2[6]).toBe(""); // 10 a caminho já cobrem os 60 dias
    expect(JSON.stringify(doc2.subtitulo)).toContain("Estimativa");
  });
});
