import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { hashPassword } from "../lib/password";
import { dataDoExpediente } from "../lib/delivery-date";
import { carregarCatalogo } from "../lib/enc-catalogo-db";
import { importarEncomendas, interpretarTexto, previaImportacao } from "../lib/enc-importacao";
import { carregarView, confirmarEncomenda, criarEncomenda, registrarRetirada } from "../lib/enc-pedidos";
import { comandasDoDia } from "../lib/enc-impressao-db";
import { listarEncomendas } from "../lib/enc-agenda";
import { isoDe, somarDias } from "../lib/enc-tempo";

// Dados 100% fictícios (o repositório é público).
const TEXTO = `PEDIDOS
07/12/2026 – SEGUNDA-FEIRA
18h30 – Cliente Teste Um
WhatsApp: (98) 98888-0001
Produto: 150 Mini Cookies de 10g.

* 50 Tradicionais.
* 50 Red Velvet.
* 50 Triplo Chocolate.

Valor total: R$ 270,00.
Valor pago: R$ 135,00.
Falta cobrar: R$ 135,00.
————————————
08/12/2026 – TERÇA-FEIRA
11h – Cliente Teste Dois
WhatsApp: (98) 98888-0002
Produto: 50 Mini Cookies de 10g.

* 15 Red Velvet.
* 15 Tradicionais.
* 20 Triplo Chocolate.

Valor total: R$ 90,00.
Valor pago: R$ 90,00.
Saldo restante: R$ 0,00.
Encomenda totalmente paga.
Palavra-chave: COCO DOURADO.
————————————
13/12/2026 – DOMINGO
14h – Cliente Teste Tres
WhatsApp: (98) 98888-0003
Produto: Cookão.

* Quantidade: 1 unidade.
* Tamanho: 20 cm.
* Massa: Red Velvet.
* Recheio: Ninho.
* Decoração com frutas: Não.

Valor total: R$ 260,00.
Valor pago: R$ 130,00.
Falta cobrar: R$ 130,00.
Palavra-chave: BAUNILHA NEVADA.
16h – Cliente Teste Quatro
Produto: 60 Cookies de 65g.

* 10 Caramelito.
* 20 Red Velvet.
* 10 Tradicionais.
* 20 Cupuaçu.

Embalagem: saquinhos transparentes.
Valor total: R$ 600,00.
Pagamento: não informado.
————————————
19/12/2026 – SÁBADO
11h – Cliente Teste Cinco
WhatsApp: (98) 98888-0005
Produto: Cookão.

* Quantidade: 1 unidade.
* Tamanho: 20 cm.
* Sabores: Tradicional e Triplo Chocolate.
* Decoração com frutas: Não.

Valor total: R$ 260,00.
Valor pago: R$ 130,00.
Falta cobrar: R$ 130,00.
Palavra-chave: CARAMELO DOURADO.
————————————
22/12/2026 – TERÇA-FEIRA
13h – Cliente Teste Seis
WhatsApp: (99) 98888-0006
Produto: 100 Mini Cookies de 10g.

* 30 Triplo Chocolate.
* 30 Tradicionais.
* 40 Red Velvet.

Embalagem: caixa da La Mia Dolce Vita.
Valor total: R$ 180,00.
Valor pago: R$ 90,00.
Falta cobrar: R$ 90,00.
Palavra-chave: CEREJA DOCE.`;

describe("importação de encomendas combinadas", () => {
  beforeEach(resetDb);

  it("lê datas, horários, produtos, sabores, valores, pagamentos e palavras-chave sem inventar nada", () => {
    const { pedidos, erros } = interpretarTexto(TEXTO);
    expect(erros).toEqual([]);
    expect(pedidos).toHaveLength(6);
    const [a, b, c, d, e, f] = pedidos;
    expect([a.dataIso, a.minutos, a.nome, a.telefone, a.produto, a.totalCents, a.pagoCents, a.palavraChave]).toEqual(["2026-12-07", 18 * 60 + 30, "Cliente Teste Um", "5598988880001", "MINI", 27000, 13500, null]);
    expect(a.sabores).toEqual([{ quantidade: 50, nome: "Tradicionais" }, { quantidade: 50, nome: "Red Velvet" }, { quantidade: 50, nome: "Triplo Chocolate" }]);
    expect([b.minutos, b.pagoCents, b.palavraChave]).toEqual([11 * 60, 9000, "COCO DOURADO"]);
    expect(c.cookao).toMatchObject({ quantidade: 1, tamanhoCm: 20, massa: "Red Velvet", recheio: "Ninho", frutas: false });
    expect([d.telefone, d.pagoCents, d.embalagem, d.totalCents, d.produto]).toEqual([null, null, "saquinhos transparentes", 60000, "COOKIE65"]);
    expect(e.cookao).toMatchObject({ saboresTexto: "Tradicional e Triplo Chocolate", massa: null });
    expect([f.dataIso, f.embalagem, f.palavraChave]).toEqual(["2026-12-22", "caixa da La Mia Dolce Vita", "CEREJA DOCE"]);
    expect(interpretarTexto("nada aqui").erros.length).toBe(1);
  });

  it("prévia: usa o cardápio quando casa e vira item livre (sem inventar sabor) quando não casa", async () => {
    const p = await previaImportacao(prisma, TEXTO);
    const [um, , tres, quatro, cinco] = p.itens;
    expect(um.plano.itens.map((i) => i.kind)).toEqual(["MINI"]);
    expect(um.plano.calculadoCents).toBe(27000);
    expect(tres.plano.itens.map((i) => i.kind)).toEqual(["COOKAO"]);
    expect(tres.plano.calculadoCents).toBe(26000);
    expect(quatro.plano.itens.every((i) => i.kind === "PERSONALIZADO")).toBe(true);
    expect(quatro.plano.calculadoCents).toBe(60000);
    expect(quatro.plano.notas.join(" ")).toMatch(/Cupuaçu/);
    expect(cinco.plano.itens[0]).toMatchObject({ kind: "PERSONALIZADO", unitPriceCents: 26000 });
    expect(p.itens.every((i) => !i.duplicada)).toBe(true);
  });

  it("cadastra tudo: valores exatos, pagamento só onde informado, chaves únicas, calendário, listagem e impressão", async () => {
    const admin = await criarDiretor();
    const r = await importarEncomendas(prisma, { userId: admin.id, texto: TEXTO });
    expect(r.criadas).toHaveLength(6);
    expect(r.puladas).toEqual([]);
    expect(new Set(r.criadas.map((c) => c.numero)).size).toBe(6);
    const chaves = r.criadas.map((c) => c.palavraChave);
    expect(chaves.every(Boolean)).toBe(true);
    expect(new Set(chaves).size).toBe(6);
    expect(chaves).toContain("COCO DOURADO");
    expect(chaves).toContain("BAUNILHA NEVADA");
    expect(chaves).toContain("CARAMELO DOURADO");
    expect(chaves).toContain("CEREJA DOCE");

    const por = (nome: string) => r.criadas.find((c) => c.cliente === nome)!;
    expect(por("Cliente Teste Um")).toMatchObject({ dataIso: "2026-12-07", minutos: 1110, totalCents: 27000, pagoCents: 13500, saldoCents: 13500 });
    expect(por("Cliente Teste Dois")).toMatchObject({ totalCents: 9000, pagoCents: 9000, saldoCents: 0 });
    expect(por("Cliente Teste Tres")).toMatchObject({ dataIso: "2026-12-13", minutos: 840, totalCents: 26000, saldoCents: 13000 });
    expect(por("Cliente Teste Seis")).toMatchObject({ dataIso: "2026-12-22", minutos: 780, totalCents: 18000, saldoCents: 9000 });

    // Quatro: sem pagamento informado → nada de pagamento inventado, fica aguardando pagamento
    const quatro = por("Cliente Teste Quatro");
    expect(await prisma.orderPayment.count({ where: { orderId: quatro.id } })).toBe(0);
    expect(quatro).toMatchObject({ totalCents: 60000, pagoCents: 0, saldoCents: 60000, situacao: "AGUARDANDO_PAGAMENTO" });
    expect((await prisma.customOrder.findUniqueOrThrow({ where: { id: quatro.id } })).phone).toBeNull();

    // pagas: valor recebido com forma "não informada", confirmadas
    const um = await prisma.orderPayment.findMany({ where: { orderId: por("Cliente Teste Um").id } });
    expect(um).toHaveLength(1);
    expect(um[0]).toMatchObject({ method: "NAO_INFORMADO", state: "CONFIRMADO", confirmedCents: 13500 });
    expect(por("Cliente Teste Um").situacao).toBe("CONFIRMADA");

    // preço do cookão com sabores juntos é o informado; embalagem preservada
    const cinco = await carregarView(prisma, por("Cliente Teste Cinco").id);
    expect(cinco.totalCents).toBe(26000);
    expect(cinco.items[0].kind).toBe("PERSONALIZADO");
    expect((await carregarView(prisma, quatro.id)).packaging).toBe("saquinhos transparentes");

    // aparecem na listagem e prontas para imprimir por data de retirada
    const lista = await listarEncomendas(prisma, { de: "2026-12-07", ate: "2026-12-22" });
    expect(lista).toHaveLength(6);
    const dia13 = await comandasDoDia(prisma, "2026-12-13");
    expect(dia13.map((c) => c.customerName)).toEqual(["Cliente Teste Tres", "Cliente Teste Quatro"]); // 14h, depois 16h
    expect(dia13.every((c) => c.impressao.status === "NAO_IMPRESSA")).toBe(true);
  });

  it("rodar de novo não duplica nada (as já cadastradas são puladas)", async () => {
    const admin = await criarDiretor();
    await importarEncomendas(prisma, { userId: admin.id, texto: TEXTO });
    const antes = await prisma.customOrder.count();
    const r2 = await importarEncomendas(prisma, { userId: admin.id, texto: TEXTO });
    expect(r2.criadas).toHaveLength(0);
    expect(r2.puladas).toHaveLength(6);
    expect(await prisma.customOrder.count()).toBe(antes);
  });

  it("mantém encomendas e clientes que já existiam; outro pedido do mesmo cliente em outra data não é duplicata", async () => {
    const admin = await criarDiretor();
    const cat = await carregarCatalogo(prisma);
    const amanha = isoDe(somarDias(dataDoExpediente(), 9));
    const ja = await criarEncomenda(prisma, { userId: admin.id, attendantId: admin.id, attendantName: "Ana", customerName: "Cliente Teste Um", phone: "5598988880001", dataIso: amanha, minutos: 13 * 60, itens: [{ kind: "MINI", sabores: [{ saborId: cat.saboresUnit.find((s) => s.kind === "MINI")!.id, quantity: 30 }] }], ehAdmin: true });
    const r = await importarEncomendas(prisma, { userId: admin.id, texto: TEXTO });
    expect(r.criadas).toHaveLength(6);
    expect(await prisma.customOrder.findUnique({ where: { id: ja.id } })).not.toBeNull();
  });
});

describe("registro pela dona (patrocínio, parceria, pago direto, item livre)", () => {
  beforeEach(resetDb);
  async function itemLivre() { return { kind: "PERSONALIZADO", descricao: "Cookies da loja parceira sem recheio", quantity: 20, unitPriceCents: 800 } as const; }
  const base = (id: string) => ({ userId: id, attendantId: id, attendantName: "Amanda", customerName: "Liga Teste", phone: null, dataIso: "2026-12-10", minutos: 9 * 60, ehAdmin: true });

  it("só a dona registra especial ou item livre", async () => {
    const op = await prisma.user.create({ data: { username: `op-${Math.random()}`, passwordHash: await hashPassword("x12345"), role: "FUNCIONARIO", status: "ATIVO", ordersAccess: "OPERACIONAL" } });
    await expect(criarEncomenda(prisma, { ...base(op.id), itens: [await itemLivre()], podeEspecial: false })).rejects.toThrow(/dona/i);
    await expect(criarEncomenda(prisma, { ...base(op.id), itens: [await itemLivre()], especial: "PATROCINIO", podeEspecial: false })).rejects.toThrow(/dona/i);
  });

  it("patrocínio e parceria nascem pagos e confirmados, em qualquer data/horário; dá para dar baixa na hora", async () => {
    const dona = await criarDiretor();
    const p = await criarEncomenda(prisma, { ...base(dona.id), itens: [await itemLivre()], especial: "PATROCINIO", podeEspecial: true, darBaixa: "Amanda" });
    const v = await carregarView(prisma, p.id);
    expect(v).toMatchObject({ serviceStatus: "CONFIRMADA", totalCents: 16000, specialType: "PATROCINIO" });
    expect(v.fin).toMatchObject({ quitado: true, saldoCents: 0 });
    expect(v.fulfillmentStatus).toBe("RETIRADA");
    const pg = await prisma.orderPayment.findMany({ where: { orderId: p.id } });
    expect(pg).toHaveLength(1);
    expect(pg[0].method).toBe("PATROCINIO");
    const par = await criarEncomenda(prisma, { ...base(dona.id), customerName: "Loja Parceira", itens: [await itemLivre()], especial: "PARCERIA", podeEspecial: true });
    expect((await carregarView(prisma, par.id)).fin.quitado).toBe(true);
  });

  it("pago direto à dona: registra o que ela recebeu e o que falta cobrar", async () => {
    const dona = await criarDiretor();
    const p = await criarEncomenda(prisma, { ...base(dona.id), itens: [await itemLivre()], especial: "PAGO_DIRETO_DONA", especialPagoCents: 10000, podeEspecial: true });
    const v = await carregarView(prisma, p.id);
    expect(v.fin).toMatchObject({ confirmadoCents: 10000, saldoCents: 6000 });
    expect(v.serviceStatus).toBe("CONFIRMADA");
    // a dona dá baixa mesmo sem estar pronta e com saldo; funcionário comum continua barrado
    await registrarRetirada(prisma, { id: p.id, userId: dona.id, quemRetirou: "Cliente", forcar: true });
    expect((await carregarView(prisma, p.id)).fulfillmentStatus).toBe("RETIRADA");
    const q = await criarEncomenda(prisma, { ...base(dona.id), itens: [await itemLivre()], especial: "PAGO_DIRETO_DONA", especialPagoCents: 1000, podeEspecial: true });
    await expect(registrarRetirada(prisma, { id: q.id, userId: dona.id, quemRetirou: "Cliente" })).rejects.toThrow();
  });

  it("confirmarEncomenda é idempotente para as especiais", async () => {
    const dona = await criarDiretor();
    const p = await criarEncomenda(prisma, { ...base(dona.id), itens: [await itemLivre()], especial: "PARCERIA", podeEspecial: true });
    const k1 = (await prisma.customOrder.findUniqueOrThrow({ where: { id: p.id } })).keyword;
    await confirmarEncomenda(prisma, { id: p.id, userId: dona.id });
    expect((await prisma.customOrder.findUniqueOrThrow({ where: { id: p.id } })).keyword).toBe(k1);
  });
});
