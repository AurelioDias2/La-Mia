import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { aplicarMovimentos, estornarMovimento, localPadrao, registrarEntrada, registrarSaida, registrarTransferencia, saldoDoItem, preverSaldos, dataOperacional } from "../lib/estoque-core";
import { buscarItens, criarItem, CodigoExistenteError, itemPorCodigo, fichaDoItem } from "../lib/estoque-itens";
import { D, converter, lerQuantidade, fmtQtd } from "../lib/estoque-unidades";

async function setup() {
  await resetDb();
  const adm = await criarDiretor();
  const loc = await localPadrao(prisma);
  return { adm, loc };
}
const tx = prisma;

describe("estoque — unidades", () => {
  it("converte kg↔g e L↔mL, bloqueia peso↔volume, lê vírgula", () => {
    expect(converter(500, "G", "KG").toString()).toBe("0.5");
    expect(converter("1.5", "L", "ML").toString()).toBe("1500");
    expect(() => converter(1, "KG", "L")).toThrow(/não dá para converter/i);
    expect(lerQuantidade("1,5")?.toString()).toBe("1.5");
    expect(lerQuantidade("2.000,25")?.toString()).toBe("2000.25");
    expect(lerQuantidade("abc")).toBeNull();
    expect(fmtQtd(D("1234.5"), "KG")).toBe("1.234,5 kg");
    expect(D("0.1").add("0.2").equals("0.3")).toBe(true);
  });
});

describe("estoque — cadastro, código e busca", () => {
  beforeEach(setup);

  it("código existente abre a ficha existente (não cadastra de novo) e zero à esquerda é preservado", async () => {
    const { adm } = await setup();
    const a = await criarItem(tx, { userId: adm.id, name: "Farinha de Trigo", type: "INGREDIENTE", unit: "KG", codigos: [{ code: "07891234567895" }], aliases: ["farinha branca"] });
    await expect(criarItem(tx, { userId: adm.id, name: "Outra", type: "INGREDIENTE", unit: "KG", codigos: [{ code: "07891234567895" }] })).rejects.toBeInstanceOf(CodigoExistenteError);
    // o leitor pode ler sem o zero da frente
    expect((await itemPorCodigo(tx, "7891234567895"))?.id).toBe(a.id);
    const salvo = await prisma.stockItemCode.findFirst({ where: { itemId: a.id, kind: "EAN" } });
    expect(salvo?.code).toBe("07891234567895");
    expect(a.internalCode).toMatch(/^LM-\d{6}$/);
  });

  it("busca 'trigo' sem acento, por apelido, por código e em qualquer ordem de palavras", async () => {
    const { adm } = await setup();
    const a = await criarItem(tx, { userId: adm.id, name: "Farinha de Trigó Especial", type: "INGREDIENTE", unit: "KG", codigos: [{ code: "789" }], aliases: ["branquinha"] });
    await criarItem(tx, { userId: adm.id, name: "Fermento", type: "INGREDIENTE", unit: "G" });
    expect((await buscarItens(tx, { q: "trigo" }, false)).map((i) => i.id)).toEqual([a.id]);
    expect((await buscarItens(tx, { q: "ESPECIAL farinha" }, false)).map((i) => i.id)).toEqual([a.id]);
    expect((await buscarItens(tx, { q: "branquinha" }, false)).map((i) => i.id)).toEqual([a.id]);
    expect((await buscarItens(tx, { q: "789" }, false))[0].id).toBe(a.id);
    expect((await buscarItens(tx, { q: a.internalCode }, false))[0].id).toBe(a.id);
    expect(await buscarItens(tx, { q: "chocolate" }, false)).toHaveLength(0);
  });

  it("custo só aparece pra quem pode ver", async () => {
    const { adm } = await setup();
    const a = await criarItem(tx, { userId: adm.id, name: "Açúcar", type: "INGREDIENTE", unit: "KG", costCents: 450 });
    expect((await buscarItens(tx, { q: "acucar" }, false))[0].costCents).toBeNull();
    expect((await buscarItens(tx, { q: "acucar" }, true))[0].costCents).toBe(450);
    expect((await fichaDoItem(tx, a.id, false))!.item.costCents).toBeNull();
  });
});

describe("estoque — movimentos", () => {
  beforeEach(setup);

  it("entrada, saída, saldo, histórico e saldo negativo bloqueado", async () => {
    const { adm, loc } = await setup();
    const farinha = await criarItem(tx, { userId: adm.id, name: "Farinha", type: "INGREDIENTE", unit: "KG" });
    await prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, origin: "Fornecedor X", linhas: [{ itemId: farinha.id, quantity: D(25) }] }));
    expect((await saldoDoItem(tx, farinha.id)).utilizavel.toString()).toBe("25");
    await prisma.$transaction((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: farinha.id, quantity: D(6) }] }));
    expect((await saldoDoItem(tx, farinha.id)).utilizavel.toString()).toBe("19");
    await expect(prisma.$transaction((t) => registrarSaida(t, { userId: adm.id, reason: "PERDA", linhas: [{ itemId: farinha.id, quantity: D(20) }] }))).rejects.toThrow(/saldo insuficiente/i);
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("19"); // nada mudou
    const ficha = await fichaDoItem(tx, farinha.id, false);
    expect(ficha!.historico).toHaveLength(2);
    expect(ficha!.historico[0]).toMatchObject({ reason: "USO_AVULSO", usuario: adm.username, local: loc.name });
    // prévia antes de confirmar
    const prev = await preverSaldos(tx, [{ itemId: farinha.id, quantity: D(-30) }]);
    expect(prev[0]).toMatchObject({ atual: "19", ficara: "-11", negativo: true });
  });

  it("entrada em gramas num item em kg converte; litros num item em kg é bloqueado", async () => {
    const { adm } = await setup();
    const sal = await criarItem(tx, { userId: adm.id, name: "Sal", type: "INGREDIENTE", unit: "KG" });
    await prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: sal.id, quantity: D(500), unit: "G" }] }));
    expect((await saldoDoItem(tx, sal.id)).fisico.toString()).toBe("0.5");
    await expect(prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: sal.id, quantity: D(1), unit: "L" }] }))).rejects.toThrow(/não dá para converter/i);
  });

  it("o mesmo envio repetido (mesma chave) não baixa duas vezes", async () => {
    const { adm } = await setup();
    const a = await criarItem(tx, { userId: adm.id, name: "Ovos", type: "INGREDIENTE", unit: "UN" });
    await prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(100) }] }));
    const envio = () => prisma.$transaction((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", chave: "envio-1", linhas: [{ itemId: a.id, quantity: D(10) }] }));
    const r1 = await envio();
    const r2 = await envio();
    expect(r1.repetido).toBe(false);
    expect(r2.repetido).toBe(true);
    expect((await saldoDoItem(tx, a.id)).fisico.toString()).toBe("90");
  });

  it("dois envios ao mesmo tempo: só as saídas válidas descontam e o saldo nunca fica negativo", async () => {
    const { adm } = await setup();
    const a = await criarItem(tx, { userId: adm.id, name: "Fermento", type: "INGREDIENTE", unit: "G" });
    await prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(100) }] }));
    const tenta = (i: number) => prisma.$transaction((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", chave: `c${i}`, linhas: [{ itemId: a.id, quantity: D(40) }] })).then(() => "ok", () => "erro");
    const res = await Promise.all([1, 2, 3, 4, 5].map(tenta));
    expect(res.filter((r) => r === "ok")).toHaveLength(2); // 100 / 40 = 2 saídas cabem
    expect((await saldoDoItem(tx, a.id)).fisico.toString()).toBe("20");
  });

  it("estorno preserva o original, não duplica e é recusado se o saldo já foi usado", async () => {
    const { adm } = await setup();
    const a = await criarItem(tx, { userId: adm.id, name: "Leite", type: "INGREDIENTE", unit: "L" });
    const ent = await prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(10) }] }));
    await prisma.$transaction((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: a.id, quantity: D(4) }] }));
    await expect(prisma.$transaction((t) => estornarMovimento(t, { movementId: ent.criados[0].id, userId: adm.id, motivo: "lançado errado" }))).rejects.toThrow(/já foi usada/i);
    const saida = await prisma.stockMovement.findFirstOrThrow({ where: { itemId: a.id, kind: "SAIDA" } });
    await prisma.$transaction((t) => estornarMovimento(t, { movementId: saida.id, userId: adm.id, motivo: "contei errado" }));
    expect((await saldoDoItem(tx, a.id)).fisico.toString()).toBe("10");
    expect(await prisma.stockMovement.findUnique({ where: { id: saida.id } })).not.toBeNull(); // o original continua lá
    await expect(prisma.$transaction((t) => estornarMovimento(t, { movementId: saida.id, userId: adm.id, motivo: "de novo" }))).rejects.toThrow(/já foi estornado/i);
    await expect(prisma.$transaction((t) => estornarMovimento(t, { movementId: saida.id, userId: adm.id, motivo: "" }))).rejects.toThrow(/motivo/i);
  });

  it("transferência mantém o total e estorna as duas pontas juntas", async () => {
    const { adm, loc } = await setup();
    const freezer = await prisma.stockLocation.create({ data: { name: "Freezer" } });
    const a = await criarItem(tx, { userId: adm.id, name: "Massa", type: "INGREDIENTE", unit: "KG" });
    await prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(10) }] }));
    await prisma.$transaction((t) => registrarTransferencia(t, { userId: adm.id, origemId: loc.id, destinoId: freezer.id, itemId: a.id, quantity: D(3) }));
    const s = await saldoDoItem(tx, a.id);
    expect(s.fisico.toString()).toBe("10");
    expect(s.porLocal.find((p) => p.locationId === freezer.id)?.fisico.toString()).toBe("3");
    expect(s.porLocal.find((p) => p.locationId === loc.id)?.fisico.toString()).toBe("7");
    const m = await prisma.stockMovement.findFirstOrThrow({ where: { kind: "TRANSFERENCIA", quantity: { lt: 0 } } });
    await prisma.$transaction((t) => estornarMovimento(t, { movementId: m.id, userId: adm.id, motivo: "local errado" }));
    expect((await saldoDoItem(tx, a.id)).porLocal.find((p) => p.locationId === loc.id)?.fisico.toString()).toBe("10");
  });

  it("lote e validade: obrigatórios quando o item controla; saída segue FEFO; vencido e quarentena saem do saldo utilizável", async () => {
    const { adm } = await setup();
    const a = await criarItem(tx, { userId: adm.id, name: "Creme de leite", type: "INGREDIENTE", unit: "UN", trackLots: true });
    await expect(prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(10) }] }))).rejects.toThrow(/lote e a validade/i);
    const dia = (n: number) => new Date(dataOperacional().getTime() + n * 86400000);
    await prisma.$transaction((t) => registrarEntrada(t, { userId: adm.id, linhas: [
      { itemId: a.id, quantity: D(10), lotCode: "L-LONGE", expiresAt: dia(60) },
      { itemId: a.id, quantity: D(5), lotCode: "L-PERTO", expiresAt: dia(10) },
      { itemId: a.id, quantity: D(7), lotCode: "L-VENCIDO", expiresAt: dia(-2) },
      { itemId: a.id, quantity: D(3), lotCode: "L-QUAR", expiresAt: dia(90), loteStatus: "QUARENTENA" },
    ] }));
    const s = await saldoDoItem(tx, a.id);
    expect(s.fisico.toString()).toBe("25");
    expect(s.utilizavel.toString()).toBe("15"); // sem vencido (7) e sem quarentena (3)
    expect(s.indisponivel.toString()).toBe("10");
    await prisma.$transaction((t) => registrarSaida(t, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: a.id, quantity: D(8) }] }));
    const lotes = (await fichaDoItem(tx, a.id, false))!.lotes;
    expect(lotes.find((l) => l.code === "L-PERTO")).toBeUndefined(); // esgotado
    expect(lotes.find((l) => l.code === "L-LONGE")?.saldo).toBe("7"); // 5 do mais próximo + 3 do outro
    // baixar o vencido usa o motivo Vencimento (única forma de tirar o que venceu)
    await prisma.$transaction((t) => registrarSaida(t, { userId: adm.id, reason: "VENCIMENTO", linhas: [{ itemId: a.id, quantity: D(7) }] }));
    expect((await saldoDoItem(tx, a.id)).indisponivel.toString()).toBe("3");
    expect((await fichaDoItem(tx, a.id, false))!.lotes.find((l) => l.code === "L-VENCIDO")).toBeUndefined();
  });

  it("devolução de cliente entra como saldo utilizável", async () => {
    const { adm } = await setup();
    const a = await criarItem(tx, { userId: adm.id, name: "Caixa de cookies", type: "MERCADORIA", unit: "UN" });
    const { registrarDevolucaoCliente } = await import("../lib/estoque-core");
    await prisma.$transaction((t) => registrarDevolucaoCliente(t, { userId: adm.id, itemId: a.id, quantity: D(2) }));
    expect((await saldoDoItem(tx, a.id)).utilizavel.toString()).toBe("2");
  });

  it("item não controlado (água) não tem saldo", async () => {
    const { adm, loc } = await setup();
    const agua = await criarItem(tx, { userId: adm.id, name: "Água", type: "INGREDIENTE", unit: "L", controlled: false });
    await expect(prisma.$transaction((t) => aplicarMovimentos(t, [{ itemId: agua.id, locationId: loc.id, quantity: D(1), kind: "ENTRADA", operationalDate: dataOperacional(), userId: adm.id }]))).rejects.toThrow(/não controla saldo/i);
  });
});

describe("estoque — quantidade digitada com a unidade junto", () => {
  it("aceita “25 kg”, “1,5 L”, “12 un” e rejeita texto sem número", async () => {
    const { lerQuantidade } = await import("../lib/estoque-unidades");
    expect(lerQuantidade("25 kg")?.toString()).toBe("25");
    expect(lerQuantidade("1,5 L")?.toString()).toBe("1.5");
    expect(lerQuantidade("12un")?.toString()).toBe("12");
    expect(lerQuantidade("120")?.toString()).toBe("120");
    expect(lerQuantidade("muito")).toBeNull();
  });
});
