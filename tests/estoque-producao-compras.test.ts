import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { dataOperacional, localPadrao, registrarEntrada, registrarSaida, saldoDoItem, estornarMovimento, isoDia } from "../lib/estoque-core";
import { criarItem, editarItem } from "../lib/estoque-itens";
import { aprovarOrdem, cancelarOrdem, concluirOrdem, criarOrdem, criarReceita, editarReceita, estornarProducao, simularProducao, rastreioDaOrdem } from "../lib/estoque-producao";
import { consumoMedio, criarPedido, enviarPedido, listarAlertas, pontoDeReposicao, receberPedido, salvarFornecedor, sugerirCompras, listarPedidos, vincularItemFornecedor } from "../lib/estoque-compras";
import { abrirContagem, aplicarContagem, contarItem, revisarContagem } from "../lib/estoque-inventario";
import { baixaDoDia, confirmarBaixaDiaria, reabrirBaixaDiaria } from "../lib/estoque-baixa";
import { hashDoArquivo, importarFornecedores, importarProdutos, lerCsv, previaProdutos } from "../lib/estoque-importacao";
import { gerarRelatorio } from "../lib/estoque-relatorios";
import { neutralizarFormula, paraCsv } from "../lib/exportacao";
import { D } from "../lib/estoque-unidades";

const T = <R>(f: (t: typeof prisma) => Promise<R>) => prisma.$transaction((t) => f(t as typeof prisma));
const tx = prisma;

async function cenarioMassa() {
  await resetDb();
  const adm = await criarDiretor();
  const loc = await localPadrao(prisma);
  const farinha = await criarItem(tx, { userId: adm.id, name: "Farinha de trigo", type: "INGREDIENTE", unit: "KG", codigos: [{ code: "7891000100103" }] });
  const fermento = await criarItem(tx, { userId: adm.id, name: "Fermento", type: "INGREDIENTE", unit: "G" });
  const agua = await criarItem(tx, { userId: adm.id, name: "Água", type: "INGREDIENTE", unit: "L", controlled: false });
  const massa = await criarItem(tx, { userId: adm.id, name: "Massa de pizza (porção)", type: "PRODUTO_FABRICADO", unit: "UN" });
  const receita = await criarReceita(tx, { userId: adm.id, produtoId: massa.id, rendimento: D(20), linhas: [{ itemId: farinha.id, quantity: D(2) }, { itemId: fermento.id, quantity: D(40) }, { itemId: agua.id, quantity: D("1.2") }] });
  return { adm, loc, farinha, fermento, agua, massa, receita };
}

describe("estoque — produção", () => {
  it("recebe um saco de 25 kg, produz 3 receitas de 2 kg e a farinha fica em 19 kg (do zero)", async () => {
    const { adm, farinha, fermento, massa, receita } = await cenarioMassa();
    await T((t) => registrarEntrada(t, { userId: adm.id, origin: "Moinho", linhas: [{ itemId: farinha.id, quantity: D(25) }, { itemId: fermento.id, quantity: D(500) }] }));

    const sim = await simularProducao(tx, { recipeId: receita.id, batches: 3 });
    expect(sim.completo).toBe(true);
    expect(sim.rendimentoPrevisto).toBe("60");
    expect(sim.lotesPossiveis).toBe(12); // 25kg/2kg = 12; fermento 500g/40g = 12; água não controla
    expect(sim.linhas.find((l) => l.nome === "Água")?.controlado).toBe(false);

    const ordem = await T((t) => criarOrdem(t, { userId: adm.id, recipeId: receita.id, batches: 3 }));
    const ap = await T((t) => aprovarOrdem(t, { orderId: ordem.id, userId: adm.id }));
    expect(ap.status).toBe("APROVADA");
    const reservado = await saldoDoItem(tx, farinha.id);
    expect(reservado.fisico.toString()).toBe("25");
    expect(reservado.reservado.toString()).toBe("6");
    expect(reservado.disponivel.toString()).toBe("19");

    await T((t) => concluirOrdem(t, { orderId: ordem.id, userId: adm.id, rendimentoReal: D(60) }));
    const s = await saldoDoItem(tx, farinha.id);
    expect(s.fisico.toString()).toBe("19");
    expect(s.reservado.toString()).toBe("0"); // reserva liberada
    expect((await saldoDoItem(tx, fermento.id)).fisico.toString()).toBe("380");
    expect((await saldoDoItem(tx, massa.id)).fisico.toString()).toBe("60");
    const o = await prisma.stockProductionOrder.findUniqueOrThrow({ where: { id: ordem.id } });
    expect(o.status).toBe("CONCLUIDA");
    expect(o.producedLotId).toBeTruthy();
    const rastro = await rastreioDaOrdem(tx, ordem.id);
    expect(rastro.filter((r) => r.tipo === "PRODUCAO_CONSUMO")).toHaveLength(2); // água não gera movimento
    expect(rastro.find((r) => r.tipo === "PRODUCAO_ENTRADA")?.lote).toBe(`P${o.number}`);
  });

  it("falta de fermento: a ordem fica pendente listando o que falta e o estoque não muda; concluir é recusado", async () => {
    const { adm, farinha, fermento, receita } = await cenarioMassa();
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: farinha.id, quantity: D(25) }, { itemId: fermento.id, quantity: D(50) }] }));
    const ordem = await T((t) => criarOrdem(t, { userId: adm.id, recipeId: receita.id, batches: 3 }));
    const ap = await T((t) => aprovarOrdem(t, { orderId: ordem.id, userId: adm.id }));
    expect(ap.status).toBe("PENDENTE_FALTA");
    expect(ap.faltas).toEqual([expect.objectContaining({ nome: "Fermento", falta: "70" })]);
    expect(await prisma.stockReservation.count()).toBe(0);
    await expect(T((t) => concluirOrdem(t, { orderId: ordem.id, userId: adm.id, rendimentoReal: D(60) }))).rejects.toThrow(/falta 70 g/i);
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("25");
    expect((await saldoDoItem(tx, fermento.id)).fisico.toString()).toBe("50");
    // chegou fermento: aprova de novo
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: fermento.id, quantity: D(100) }] }));
    expect((await T((t) => aprovarOrdem(t, { orderId: ordem.id, userId: adm.id }))).status).toBe("APROVADA");
  });

  it("confirmações repetidas/simultâneas da mesma ordem baixam o estoque uma vez só", async () => {
    const { adm, farinha, fermento, massa, receita } = await cenarioMassa();
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: farinha.id, quantity: D(25) }, { itemId: fermento.id, quantity: D(500) }] }));
    const ordem = await T((t) => criarOrdem(t, { userId: adm.id, recipeId: receita.id, batches: 3 }));
    await T((t) => aprovarOrdem(t, { orderId: ordem.id, userId: adm.id }));
    const resultados = await Promise.all([1, 2, 3, 4].map(() => T((t) => concluirOrdem(t, { orderId: ordem.id, userId: adm.id, rendimentoReal: D(60) })).then(() => "ok", (e: Error) => e.message)));
    expect(resultados.filter((r) => r === "ok")).toHaveLength(1);
    expect(resultados.filter((r) => /já foi concluída/.test(r))).toHaveLength(3);
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("19");
    expect((await saldoDoItem(tx, massa.id)).fisico.toString()).toBe("60");
  });

  it("rendimento real diferente exige motivo; 58 porções entram no produto final", async () => {
    const { adm, farinha, fermento, massa, receita } = await cenarioMassa();
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: farinha.id, quantity: D(25) }, { itemId: fermento.id, quantity: D(500) }] }));
    const ordem = await T((t) => criarOrdem(t, { userId: adm.id, recipeId: receita.id, batches: 3 }));
    await expect(T((t) => concluirOrdem(t, { orderId: ordem.id, userId: adm.id, rendimentoReal: D(58) }))).rejects.toThrow(/motivo da diferença/i);
    await T((t) => concluirOrdem(t, { orderId: ordem.id, userId: adm.id, rendimentoReal: D(58), motivoDiferenca: "Queimou 2 porções" }));
    expect((await saldoDoItem(tx, massa.id)).fisico.toString()).toBe("58");
    const o = await prisma.stockProductionOrder.findUniqueOrThrow({ where: { id: ordem.id } });
    expect(o.plannedYield.toString()).toBe("60");
    expect(o.varianceReason).toBe("Queimou 2 porções");
  });

  it("estorno de produção devolve insumos e tira o produto; recusa se o produto já foi usado", async () => {
    const { adm, farinha, fermento, massa, receita } = await cenarioMassa();
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: farinha.id, quantity: D(25) }, { itemId: fermento.id, quantity: D(500) }] }));
    const o1 = await T((t) => criarOrdem(t, { userId: adm.id, recipeId: receita.id, batches: 1 }));
    await T((t) => concluirOrdem(t, { orderId: o1.id, userId: adm.id, rendimentoReal: D(20) }));
    await T((t) => estornarProducao(t, { orderId: o1.id, userId: adm.id, motivo: "ordem lançada por engano" }));
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("25");
    expect((await saldoDoItem(tx, massa.id)).fisico.toString()).toBe("0");
    expect((await prisma.stockProductionOrder.findUniqueOrThrow({ where: { id: o1.id } })).status).toBe("ESTORNADA");
    expect(await prisma.stockMovement.count({ where: { refId: o1.id, kind: "PRODUCAO_CONSUMO" } })).toBe(2); // originais preservados
    // segunda ordem: vende parte do produto e tenta estornar
    const o2 = await T((t) => criarOrdem(t, { userId: adm.id, recipeId: receita.id, batches: 1 }));
    await T((t) => concluirOrdem(t, { orderId: o2.id, userId: adm.id, rendimentoReal: D(20) }));
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "VENDA_MANUAL", linhas: [{ itemId: massa.id, quantity: D(5) }] }));
    await expect(T((t) => estornarProducao(t, { orderId: o2.id, userId: adm.id, motivo: "erro" }))).rejects.toThrow(/já foi usada|contagem/i);
    expect((await saldoDoItem(tx, massa.id)).fisico.toString()).toBe("15"); // nada mudou
    const entrada = await prisma.stockMovement.findFirstOrThrow({ where: { refId: o2.id, kind: "PRODUCAO_ENTRADA" } });
    await expect(T((t) => estornarMovimento(t, { movementId: entrada.id, userId: adm.id, motivo: "motivo qualquer" }))).rejects.toThrow(/produção/i);
  });

  it("receita nova vira versão nova e a ordem antiga continua apontando pra versão em que foi feita; cancelar libera reserva", async () => {
    const { adm, farinha, fermento, receita } = await cenarioMassa();
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: farinha.id, quantity: D(25) }, { itemId: fermento.id, quantity: D(500) }] }));
    const antiga = await T((t) => criarOrdem(t, { userId: adm.id, recipeId: receita.id, batches: 2 }));
    await T((t) => aprovarOrdem(t, { orderId: antiga.id, userId: adm.id }));
    expect((await saldoDoItem(tx, farinha.id)).reservado.toString()).toBe("4");
    await T((t) => editarReceita(t, { userId: adm.id, recipeId: receita.id, rendimento: D(25), linhas: [{ itemId: farinha.id, quantity: D("2.5") }, { itemId: fermento.id, quantity: D(40) }] }));
    const nova = await T((t) => criarOrdem(t, { userId: adm.id, recipeId: receita.id, batches: 1 }));
    const [vAntiga, vNova] = await Promise.all([prisma.stockRecipeVersion.findUniqueOrThrow({ where: { id: antiga.versionId } }), prisma.stockRecipeVersion.findUniqueOrThrow({ where: { id: nova.versionId } })]);
    expect([vAntiga.version, vNova.version]).toEqual([1, 2]);
    expect(nova.plannedYield.toString()).toBe("25");
    await T((t) => cancelarOrdem(t, { orderId: antiga.id, userId: adm.id }));
    expect((await saldoDoItem(tx, farinha.id)).reservado.toString()).toBe("0");
  });
});

describe("estoque — compras, alertas e reposição", () => {
  beforeEach(async () => { await resetDb(); });

  it("disponível 13→12 kg com mínimo 12 gera alerta; recebimento parcial atualiza saldo e pendente; passar de 12 resolve o alerta", async () => {
    const adm = await criarDiretor();
    const forn = await T((t) => salvarFornecedor(t, { userId: adm.id, name: "Moinho Sul", leadTimeDays: 3 }));
    const farinha = await criarItem(tx, { userId: adm.id, name: "Farinha", type: "INGREDIENTE", unit: "KG", minQty: D(12), supplierId: forn.id });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: farinha.id, quantity: D(13) }] }));
    expect(await listarAlertas(tx)).toHaveLength(0);
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: farinha.id, quantity: D(1) }] }));
    const [a] = await listarAlertas(tx);
    expect(a).toMatchObject({ nome: "Farinha", disponivel: "12", minimo: "12", fornecedor: "Moinho Sul", zerado: false });

    const pedido = await T((t) => criarPedido(t, { userId: adm.id, supplierId: forn.id, linhas: [{ itemId: farinha.id, quantity: D(10) }] }));
    await T((t) => enviarPedido(t, { userId: adm.id, orderId: pedido.id }));
    expect((await listarAlertas(tx))[0].pedidoAberto[0]).toMatchObject({ numero: pedido.number, pendente: "10", atrasado: false });
    expect((await listarAlertas(tx))[0].previsao).toBe("22"); // 12 hoje + 10 no prazo
    // o saldo NÃO sobe com o pedido
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("12");

    const linha = (await prisma.stockPurchaseLine.findFirstOrThrow({ where: { orderId: pedido.id } })).id;
    const status = await T((t) => receberPedido(t, { userId: adm.id, orderId: pedido.id, chave: "rec-1", linhas: [{ lineId: linha, quantity: D("0.5") }] }));
    expect(status).toBe("PARCIAL");
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("12.5");
    expect(await listarAlertas(tx)).toHaveLength(0); // passou de 12: resolve
    const [p] = await listarPedidos(tx, ["PARCIAL"]);
    expect(p.linhas[0]).toMatchObject({ recebido: "0.5", pendente: "9.5" });
    // reenvio do mesmo recebimento não soma de novo
    await T((t) => receberPedido(t, { userId: adm.id, orderId: pedido.id, chave: "rec-1", linhas: [{ lineId: linha, quantity: D("0.5") }] })).catch(() => null);
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("12.5");
    // resto do pedido
    expect(await T((t) => receberPedido(t, { userId: adm.id, orderId: pedido.id, chave: "rec-2", linhas: [{ lineId: linha, quantity: D("9.5") }] }))).toBe("RECEBIDO");
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("22");
    // estornar o recebimento volta o pedido pra parcial
    const ent = await prisma.stockMovement.findFirstOrThrow({ where: { idempotencyKey: `rec-2:${linha}:0` } });
    await T((t) => estornarMovimento(t, { movementId: ent.id, userId: adm.id, motivo: "caminhão voltou" }));
    expect((await prisma.stockPurchaseOrder.findUniqueOrThrow({ where: { id: pedido.id } })).status).toBe("PARCIAL");
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("12.5");
  });

  it("pedido atrasado é avisado e não entra na previsão; pedido em rascunho não conta", async () => {
    const adm = await criarDiretor();
    const forn = await T((t) => salvarFornecedor(t, { userId: adm.id, name: "Atrasadão" }));
    const it = await criarItem(tx, { userId: adm.id, name: "Açúcar", type: "INGREDIENTE", unit: "KG", minQty: D(5), supplierId: forn.id });
    const ontem = isoDia(new Date(dataOperacional().getTime() - 2 * 86400000));
    const p = await T((t) => criarPedido(t, { userId: adm.id, supplierId: forn.id, expectedAt: ontem, linhas: [{ itemId: it.id, quantity: D(20) }] }));
    expect((await listarAlertas(tx))[0].pedidoAberto).toHaveLength(0); // rascunho
    await T((t) => enviarPedido(t, { userId: adm.id, orderId: p.id }));
    const [a] = await listarAlertas(tx);
    expect(a.pedidoAberto[0].atrasado).toBe(true);
    expect(a.previsao).toBe("0"); // atrasado não entra na conta
    expect(a.zerado).toBe(true);
    expect((await listarPedidos(tx))[0].atrasado).toBe(true);
  });

  it("zerados vêm primeiro; sugestão de compra arredonda pra embalagem e agrupa por fornecedor com texto pronto", async () => {
    const adm = await criarDiretor();
    const f1 = await T((t) => salvarFornecedor(t, { userId: adm.id, name: "Moinho" }));
    const f2 = await T((t) => salvarFornecedor(t, { userId: adm.id, name: "Laticínio" }));
    const farinha = await criarItem(tx, { userId: adm.id, name: "Farinha", type: "INGREDIENTE", unit: "KG", minQty: D(12), targetQty: D(40), supplierId: f1.id, packagings: [{ name: "saco 25 kg", quantity: D(25) }] });
    const leite = await criarItem(tx, { userId: adm.id, name: "Leite", type: "INGREDIENTE", unit: "L", minQty: D(10), targetQty: D(30), supplierId: f2.id, packagings: [{ name: "caixa com 12", quantity: D(12) }] });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: farinha.id, quantity: D(11) }] })); // 11 ≤ 12; leite zerado
    const alertas = await listarAlertas(tx);
    expect(alertas.map((a) => a.nome)).toEqual(["Leite", "Farinha"]); // zerado primeiro
    const sug = await sugerirCompras(tx);
    const moinho = sug.find((g) => g.fornecedor === "Moinho")!;
    expect(moinho.itens[0]).toMatchObject({ nome: "Farinha", quantidade: "50", embalagem: "saco 25 kg", pacotes: "2" }); // alvo 40 − 11 = 29 → 2 sacos
    expect(sug.find((g) => g.fornecedor === "Laticínio")!.itens[0]).toMatchObject({ quantidade: "36", pacotes: "3" }); // 30 → 3 caixas de 12
    expect(moinho.texto).toContain("2 × saco 25 kg Farinha (50 kg)");
    void leite;
  });

  it("ponto de reposição = consumo médio × prazo + margem (4 kg/dia × 3 dias + 4 = 16); poucos dados são sinalizados", async () => {
    expect(pontoDeReposicao(D(4), 3, D(4)).toString()).toBe("16");
    const adm = await criarDiretor();
    const it = await criarItem(tx, { userId: adm.id, name: "Farinha", type: "INGREDIENTE", unit: "KG" });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: it.id, quantity: D(500) }] }));
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: it.id, quantity: D(10) }] }));
    expect((await consumoMedio(tx, it.id)).dadosInsuficientes).toBe(true); // 1 evento, histórico de 1 dia
    // histórico de 30 dias com 120 kg consumidos → 4 kg/dia
    await prisma.stockMovement.updateMany({ where: { itemId: it.id }, data: { createdAt: new Date(Date.now() - 30 * 86400000) } });
    for (let i = 0; i < 4; i++) await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: it.id, quantity: D(27.5) }] }));
    const m = await consumoMedio(tx, it.id);
    expect(m.totalNoPeriodo.toString()).toBe("120");
    expect(m.porDia.toString()).toBe("4");
    expect(m.dadosInsuficientes).toBe(false);
  });

  it("quem só opera não muda mínimo/custo (o servidor recusa)", async () => {
    const adm = await criarDiretor();
    const it = await criarItem(tx, { userId: adm.id, name: "Sal", type: "INGREDIENTE", unit: "KG" });
    await expect(editarItem(tx, it.id, adm.id, false, { minQty: D(5) })).rejects.toThrow(/só o gestor/i);
    await expect(editarItem(tx, it.id, adm.id, false, { costCents: 100 })).rejects.toThrow(/só o gestor/i);
    await editarItem(tx, it.id, adm.id, false, { name: "Sal grosso" });
    await editarItem(tx, it.id, adm.id, true, { minQty: D(5), costCents: 100 });
    expect((await prisma.stockItem.findUniqueOrThrow({ where: { id: it.id } })).minQty?.toString()).toBe("5");
  });

  it("recebimento por embalagem (pacotes) e vínculo fornecedor-item", async () => {
    const adm = await criarDiretor();
    const forn = await T((t) => salvarFornecedor(t, { userId: adm.id, name: "Moinho" }));
    const it = await criarItem(tx, { userId: adm.id, name: "Farinha", type: "INGREDIENTE", unit: "KG", packagings: [{ name: "saco 25 kg", quantity: D(25) }] });
    const emb = (await prisma.stockPackaging.findFirstOrThrow({ where: { itemId: it.id } })).id;
    await T((t) => vincularItemFornecedor(t, { userId: adm.id, supplierId: forn.id, itemId: it.id, priceCents: 400, packagingId: emb, preferred: true }));
    const p = await T((t) => criarPedido(t, { userId: adm.id, supplierId: forn.id, linhas: [{ itemId: it.id, pacotes: D(2), packagingId: emb }] }));
    await T((t) => enviarPedido(t, { userId: adm.id, orderId: p.id }));
    const l = await prisma.stockPurchaseLine.findFirstOrThrow({ where: { orderId: p.id } });
    expect(l.orderedQty.toString()).toBe("50");
    await T((t) => receberPedido(t, { userId: adm.id, orderId: p.id, linhas: [{ lineId: l.id, pacotes: D(1) }] }));
    expect((await saldoDoItem(tx, it.id)).fisico.toString()).toBe("25");
  });
});

describe("estoque — inventário e baixa diária", () => {
  beforeEach(async () => { await resetDb(); });

  it("contagem: só o ajuste aprovado vira movimento; se o saldo mudou durante a contagem, pede recontagem", async () => {
    const adm = await criarDiretor();
    const a = await criarItem(tx, { userId: adm.id, name: "Farinha", type: "INGREDIENTE", unit: "KG", category: "Secos" });
    const b = await criarItem(tx, { userId: adm.id, name: "Açúcar", type: "INGREDIENTE", unit: "KG", category: "Secos" });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(10) }, { itemId: b.id, quantity: D(8) }] }));
    const c = await T((t) => abrirContagem(t, { userId: adm.id, category: "Secos" }));
    await T((t) => contarItem(t, { countId: c.id, itemId: a.id, quantity: D(9) }));
    await T((t) => contarItem(t, { countId: c.id, itemId: b.id, quantity: D(8) }));
    // durante a contagem alguém usa farinha
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: a.id, quantity: D(2) }] }));
    const rev = await revisarContagem(tx, c.id);
    const la = rev.linhas.find((l) => l.itemId === a.id)!;
    expect(la.mudouDuranteContagem).toBe(true);
    expect(la.movimentosDesdeInicio).toHaveLength(1);
    await expect(T((t) => aplicarContagem(t, { countId: c.id, userId: adm.id, aprovar: [a.id] }))).rejects.toThrow(/conte de novo/i);
    await T((t) => contarItem(t, { countId: c.id, itemId: a.id, quantity: D(7) })); // recontou: 8 no sistema, 7 contados
    const rev2 = await revisarContagem(tx, c.id);
    expect(rev2.linhas.find((l) => l.itemId === a.id)).toMatchObject({ mudouDuranteContagem: false, diferenca: "-1" });
    // aprova só a farinha; o açúcar (sem diferença) fica fora
    const r = await T((t) => aplicarContagem(t, { countId: c.id, userId: adm.id, aprovar: [a.id], encerrar: true }));
    expect(r.ajustados).toEqual([expect.objectContaining({ nome: "Farinha", diferenca: "-1" })]);
    expect((await saldoDoItem(tx, a.id)).fisico.toString()).toBe("7");
    expect((await saldoDoItem(tx, b.id)).fisico.toString()).toBe("8");
    expect((await prisma.stockCount.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("APLICADA");
    expect((await prisma.stockMovement.findFirstOrThrow({ where: { kind: "AJUSTE_INVENTARIO" } })).note).toContain("Contagem #");
  });

  it("baixa diária mostra o que já foi registrado no dia, recusa baixar de novo e reabre por estorno", async () => {
    const adm = await criarDiretor();
    const a = await criarItem(tx, { userId: adm.id, name: "Embalagem", type: "EMBALAGEM", unit: "UN" });
    const b = await criarItem(tx, { userId: adm.id, name: "Cobertura", type: "INGREDIENTE", unit: "KG" });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(100) }, { itemId: b.id, quantity: D(10) }] }));
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "VENDA_MANUAL", linhas: [{ itemId: a.id, quantity: D(5) }] }));
    const dia = await baixaDoDia(tx);
    expect(dia.registrados).toEqual([expect.objectContaining({ nome: "Embalagem", total: "5", porOrigem: { VENDA_MANUAL: "5" } })]);
    await T((t) => confirmarBaixaDiaria(t, { userId: adm.id, chave: "bd-1", linhas: [{ itemId: a.id, quantity: D(20) }, { itemId: b.id, quantity: D("1.5") }] }));
    expect((await saldoDoItem(tx, a.id)).fisico.toString()).toBe("75");
    await expect(T((t) => confirmarBaixaDiaria(t, { userId: adm.id, chave: "bd-2", linhas: [{ itemId: a.id, quantity: D(20) }] }))).rejects.toThrow(/já existe baixa diária/i);
    expect((await baixaDoDia(tx)).jaFeita).toBe(true);
    await T((t) => reabrirBaixaDiaria(t, { userId: adm.id, dia: isoDia(dataOperacional()), motivo: "esqueci um item" }));
    expect((await saldoDoItem(tx, a.id)).fisico.toString()).toBe("95");
    expect((await saldoDoItem(tx, b.id)).fisico.toString()).toBe("10");
    expect((await baixaDoDia(tx)).jaFeita).toBe(false);
  });
});

describe("estoque — importação (MarketUP) e relatórios", () => {
  beforeEach(async () => { await resetDb(); });

  const csv = [
    "ID;Nome;Código de barras;Unidade;Categoria;Estoque mínimo;Saldo;Custo;Fornecedor",
    "101;Farinha de trigo;0078910001001;kg;Secos;12;25;4,50;Moinho Sul",
    "102;Fermento biológico;7891000200201;g;Secos;200;500;;Moinho Sul",
    "103;Caixa de papelão;;cx;Embalagens;;;",
    "104;;123;un;;;;",
    "105;Leite;7891000300301;L;Laticínios;10;-3;",
    "101;Farinha de trigo (repetida);0078910001001;kg;Secos;12;25;4,50;Moinho Sul",
  ].join("\n");

  it("prévia aponta duplicado, unidade incompatível, nome vazio e saldo negativo sem gravar nada", async () => {
    const { previa, resumo } = await previaProdutos(tx, lerCsv(csv));
    expect(resumo).toMatchObject({ total: 6, novos: 2, erros: 3, duplicados: 1 });
    expect(previa.find((l) => l.linha === 4)!.erros[0]).toMatch(/Unidade “cx”/);
    expect(previa.find((l) => l.linha === 5)!.erros[0]).toMatch(/Nome vazio/);
    expect(previa.find((l) => l.linha === 6)!.erros[0]).toMatch(/negativo/);
    expect(previa.find((l) => l.linha === 7)!.status).toBe("DUPLICADO_NO_ARQUIVO");
    expect(await prisma.stockItem.count()).toBe(0);
  });

  it("importar o mesmo arquivo duas vezes não duplica item nem saldo; código com zero à esquerda é preservado", async () => {
    const adm = await criarDiretor();
    const plan = lerCsv(csv);
    const hash = hashDoArquivo(csv);
    const r1 = await importarProdutos(prisma, { userId: adm.id, plan, fileName: "produtos.csv", fileHash: hash });
    expect(r1).toMatchObject({ criados: 2, saldosCriados: 2, jaImportadoAntes: false });
    const r2 = await importarProdutos(prisma, { userId: adm.id, plan, fileName: "produtos.csv", fileHash: hash });
    expect(r2).toMatchObject({ criados: 0, saldosCriados: 0, jaExistiam: 2, jaImportadoAntes: true });
    expect(await prisma.stockItem.count()).toBe(2);
    const farinha = await prisma.stockItem.findUniqueOrThrow({ where: { sourceId: "101" }, include: { codes: true } });
    expect(farinha.codes.map((c) => c.code)).toContain("0078910001001");
    expect(farinha.costCents).toBe(450);
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("25");
    expect(await prisma.stockSupplier.count()).toBe(1);
    expect(await prisma.stockMovement.count()).toBe(2);
  });

  it("importa fornecedores sem duplicar", async () => {
    const adm = await criarDiretor();
    const plan = lerCsv("Nome;Telefone;Email\nMoinho;9999;a@b.c\nMoinho;1;x\nLaticínio;8888;");
    const r = await importarFornecedores(prisma, { userId: adm.id, plan, fileHash: "h1" });
    expect(r).toMatchObject({ criados: 2, existentes: 0 });
    expect(r.problemas).toHaveLength(1);
    expect(await importarFornecedores(prisma, { userId: adm.id, plan, fileHash: "h1" })).toMatchObject({ criados: 0, existentes: 2 });
  });

  it("relatórios: Kardex fecha com o saldo, posição por data, custo só pra quem pode e exportação neutraliza fórmula", async () => {
    const adm = await criarDiretor();
    const a = await criarItem(tx, { userId: adm.id, name: "=HYPERLINK(\"http://x\")", type: "INGREDIENTE", unit: "KG", costCents: 500, codigos: [{ code: "0001234" }] });
    await T((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(10) }] }));
    await T((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: a.id, quantity: D("2.5") }] }));
    const k = await gerarRelatorio(tx, "kardex", { itemId: a.id }, false);
    const tab = k.secoes.find((s) => s.tipo === "tabela");
    expect(tab && tab.tipo === "tabela" && tab.linhas.map((l) => l[7])).toEqual(["10", "7,5"]);
    expect(k.secoes[0]).toMatchObject({ tipo: "linhas", linhas: [{ rotulo: "Saldo inicial", valor: "0" }, { rotulo: "Saldo final", valor: "7,5", destaque: true }] });

    const semCusto = await gerarRelatorio(tx, "posicao", {}, false);
    const comCusto = await gerarRelatorio(tx, "posicao", {}, true);
    expect(JSON.stringify(semCusto)).not.toContain("Valor total");
    expect(JSON.stringify(comCusto)).toContain("Valor total do estoque");
    const antes = await gerarRelatorio(tx, "posicao", { ate: new Date(dataOperacional().getTime() - 86400000) }, false);
    const t0 = antes.secoes[0];
    expect(t0.tipo === "tabela" && t0.linhas[0][3]).toBe("0"); // ontem ainda não tinha nada

    const itens = await gerarRelatorio(tx, "itens", {}, false);
    const csvOut = paraCsv(itens);
    expect(csvOut.startsWith("﻿")).toBe(true);
    expect(csvOut).toContain("'=HYPERLINK"); // fórmula neutralizada
    expect(csvOut).toContain("0001234"); // código como texto, zero preservado
    expect(neutralizarFormula("-5")).toBe("-5");
    expect(neutralizarFormula("+55 98 9999")).toBe("'+55 98 9999");
  });
});
