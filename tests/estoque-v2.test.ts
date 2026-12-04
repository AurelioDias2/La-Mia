import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { dataOperacional, isoDia, localPadrao, registrarEntrada, registrarSaida, saldoDoItem } from "../lib/estoque-core";
import { criarItem, editarItem, ItemParecidoError } from "../lib/estoque-itens";
import { D } from "../lib/estoque-unidades";
import { classificar, consultarEstoque } from "../lib/estoque-situacao";
import { lerConfig, salvarConfig } from "../lib/estoque-config";
import { atualizarNota, cancelarNota, criarNota, efetivarNota, NotaDuplicadaError, obterNota, parseNFeXml } from "../lib/estoque-notas";
import { lerNotaComIA } from "../lib/nota-ia";
import { registrarPerda, resolverPerda } from "../lib/estoque-perdas";
import { pedirCorrecao, resolverCorrecao } from "../lib/estoque-correcoes";
import { baixaDoDia, confirmarBaixaDiaria, marcarSemConsumo, painelDeFechamento, reabrirBaixaDiaria, salvarRascunho, lerRascunho } from "../lib/estoque-baixa";
import { abrirEmbalagem } from "../lib/estoque-lotes";
import { listarNotificacoes, marcarLidas } from "../lib/estoque-notificacoes";
import { extratoDoItem } from "../lib/estoque-extrato";
import { painelAdmin } from "../lib/estoque-painel";

const tx = prisma;
async function setup() {
  await resetDb();
  const adm = await criarDiretor();
  const loc = await localPadrao(prisma);
  return { adm, loc };
}
const dia = (n: number) => new Date(dataOperacional().getTime() + n * 86400000);

const XML = (chave = "35261012345678000190550010000012341000012345", numero = "1234") => `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${chave}">
<ide><nNF>${numero}</nNF><serie>1</serie><dhEmi>2026-12-01T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>12345678000190</CNPJ><xNome>Distribuidora Doce Ltda</xNome></emit>
<det nItem="1"><prod><cProd>FAR25</cProd><cEAN>7891000100103</cEAN><xProd>FARINHA TRIGO 25KG</xProd><uCom>KG</uCom><qCom>50.0000</qCom><vUnCom>4.0000</vUnCom><vProd>200.00</vProd>
<rastro><nLote>L77</nLote><qLote>50.000</qLote><dFab>2026-11-01</dFab><dVal>2027-05-01</dVal></rastro></prod></det>
<det nItem="2"><prod><cProd>CX10</cProd><cEAN>SEM GTIN</cEAN><xProd>CAIXA PRESENTE</xProd><uCom>UN</uCom><qCom>10.0000</qCom><vUnCom>2.5000</vUnCom><vProd>25.00</vProd></prod></det>
<total><ICMSTot><vNF>225.00</vNF><vFrete>0.00</vFrete><vDesc>0.00</vDesc></ICMSTot></total>
</infNFe></NFe></nfeProc>`;

describe("estoque v2 — situação do estoque", () => {
  it("classifica com prioridade (sem estoque > crítico > baixo > excessivo > normal) e sinaliza sem mínimo", () => {
    expect(classificar({ disponivel: D(0), min: D(5), critico: D(2) })).toBe("SEM_ESTOQUE");
    expect(classificar({ disponivel: D(2), min: D(5), critico: D(2) })).toBe("CRITICO");
    expect(classificar({ disponivel: D(5), min: D(5), critico: D(2) })).toBe("BAIXO");
    expect(classificar({ disponivel: D(6), min: D(5), max: D(20) })).toBe("NORMAL");
    expect(classificar({ disponivel: D(21), min: D(5), max: D(20) })).toBe("EXCESSIVO");
    expect(classificar({ disponivel: D(9) })).toBe("SEM_MINIMO");
  });

  it("consulta traz situação, próxima validade, nº de lotes e pendências sem inventar parâmetro", async () => {
    const { adm } = await setup();
    const a = await criarItem(tx, { userId: adm.id, name: "Leite", type: "INGREDIENTE", unit: "L", minQty: D(10), trackLots: true });
    const b = await criarItem(tx, { userId: adm.id, name: "Granulado", type: "INGREDIENTE", unit: "KG" });
    await registrarEntrada(tx, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(8), lotCode: "A1", expiresAt: dia(10) }, { itemId: a.id, quantity: D(5), lotCode: "A2", expiresAt: dia(40) }] });
    await registrarEntrada(tx, { userId: adm.id, linhas: [{ itemId: b.id, quantity: D(3) }] });
    const l = await consultarEstoque(tx, {}, true);
    const leite = l.find((x) => x.id === a.id)!;
    expect(leite.situacao).toBe("NORMAL");
    expect(leite.lotes).toBe(2);
    expect(leite.proximaValidade).toBe(isoDia(dia(10)));
    const gran = l.find((x) => x.id === b.id)!;
    expect(gran.situacao).toBe("SEM_MINIMO");
    expect(gran.pendencias).toContain("SEM_MINIMO");
    expect((await consultarEstoque(tx, { situacao: "SEM_MINIMO" }, false)).map((x) => x.id)).toEqual([b.id]);
  });
});

describe("estoque v2 — itens", () => {
  it("avisa nome repetido e só o Gestor mexe em item já movimentado", async () => {
    const { adm } = await setup();
    const a = await criarItem(tx, { userId: adm.id, name: "Açúcar refinado", type: "INGREDIENTE", unit: "KG" });
    await expect(criarItem(tx, { userId: adm.id, name: "acucar REFINADO", type: "INGREDIENTE", unit: "KG" })).rejects.toBeInstanceOf(ItemParecidoError);
    await criarItem(tx, { userId: adm.id, name: "acucar REFINADO", type: "INGREDIENTE", unit: "KG", permitirNomeIgual: true });
    await registrarEntrada(tx, { userId: adm.id, linhas: [{ itemId: a.id, quantity: D(2) }] });
    await expect(editarItem(tx, a.id, adm.id, false, { name: "Outro nome" })).rejects.toThrow(/só o gestor/i);
    await expect(editarItem(tx, a.id, adm.id, false, { maxQty: D(10) })).rejects.toThrow(/só o gestor/i);
    await editarItem(tx, a.id, adm.id, false, { notes: "Guardar fechado", storageCondition: "Seco e fresco" });
    await editarItem(tx, a.id, adm.id, true, { name: "Açúcar fino", maxQty: D(10), criticalQty: D(1) });
    const r = await prisma.stockItem.findUniqueOrThrow({ where: { id: a.id } });
    expect([r.name, r.maxQty?.toString(), r.notes]).toEqual(["Açúcar fino", "10", "Guardar fechado"]);
  });
});

describe("estoque v2 — nota fiscal", () => {
  it("lê o XML da NF-e (cabeçalho, itens, EAN, lote e validade)", () => {
    const n = parseNFeXml(XML());
    expect(n.supplierName).toBe("Distribuidora Doce Ltda");
    expect(n.supplierCnpj).toBe("12345678000190");
    expect(n.accessKey).toHaveLength(44);
    expect(n.totalCents).toBe(22500);
    expect(n.linhas).toHaveLength(2);
    expect(n.linhas[0]).toMatchObject({ ean: "7891000100103", unit: "KG", totalCents: 20000 });
    expect(n.linhas[0].lots?.[0]).toMatchObject({ code: "L77", expiresAt: "2027-05-01", manufacturedAt: "2026-11-01" });
    expect(n.linhas[1].ean).toBeNull(); // "SEM GTIN" não vira código de barras
    expect(() => parseNFeXml("<xml>lixo</xml>")).toThrow(/NF-e/);
  });

  it("fluxo completo: envia, bloqueia duplicada, confere, só dá entrada quando tudo certo, aprende o vínculo e não duplica", async () => {
    const { adm } = await setup();
    const farinha = await criarItem(tx, { userId: adm.id, name: "Farinha de trigo", type: "INGREDIENTE", unit: "KG", trackLots: true, codigos: [{ code: "7891000100103" }] });
    const caixa = await criarItem(tx, { userId: adm.id, name: "Caixa presente", type: "EMBALAGEM", unit: "UN" });
    const nota = await criarNota(tx, { userId: adm.id, kind: "XML", lida: parseNFeXml(XML()), readStatus: "LIDO", arquivo: { nome: "nf.xml", mime: "text/xml", dados: Buffer.from(XML()) } });
    // EAN já ligou a farinha sozinho; a caixa não (sem EAN) fica pra pessoa escolher
    let v = await obterNota(tx, nota.id, true);
    expect(v.linhas[0].itemId).toBe(farinha.id);
    expect(v.linhas[1].itemId).toBeNull();
    expect(v.linhas[1].sugestoes.map((s) => s.id)).toContain(caixa.id);

    // duplicada: mesma chave
    const err = await criarNota(tx, { userId: adm.id, kind: "XML", lida: parseNFeXml(XML()), arquivo: { nome: "nf.xml", mime: "text/xml", dados: Buffer.from(XML()) } }).catch((e) => e);
    expect(err).toBeInstanceOf(NotaDuplicadaError);
    expect(err.notaId).toBe(nota.id);

    // incompleta: nada dá entrada
    await expect(efetivarNota(tx, { id: nota.id, userId: adm.id })).rejects.toThrow(/ainda não pode dar entrada/i);
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("0");

    // conferência: a caixa chegou com 8 (nota diz 10): exige motivo
    v = await atualizarNota(tx, { id: nota.id, userId: adm.id, gestor: true, linhas: v.linhas.map((l) => (l.position === 1
      ? { id: l.id, checked: true, receivedQty: "50" }
      : { id: l.id, itemId: caixa.id, checked: true, receivedQty: "8" })) });
    await expect(efetivarNota(tx, { id: nota.id, userId: adm.id })).rejects.toThrow(/motivo da diferença/i);
    // lote da farinha não bate com o recebido
    await atualizarNota(tx, { id: nota.id, userId: adm.id, gestor: true, linhas: v.linhas.map((l) => (l.position === 1 ? { id: l.id, lots: [{ code: "L77", expiresAt: "2027-05-01", quantity: "40" }] } : { id: l.id, divergenceNote: "2 caixas vieram amassadas e foram devolvidas" })) });
    await expect(efetivarNota(tx, { id: nota.id, userId: adm.id })).rejects.toThrow(/lotes somam/i);
    await atualizarNota(tx, { id: nota.id, userId: adm.id, gestor: true, linhas: v.linhas.map((l) => (l.position === 1 ? { id: l.id, lots: [{ code: "L77", expiresAt: "2027-05-01", quantity: "50" }] } : { id: l.id })) });

    const r = await efetivarNota(tx, { id: nota.id, userId: adm.id });
    expect(r.linhas).toBe(2);
    expect(r.divergencias.join(" ")).toMatch(/amassadas/);
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("50");
    expect((await saldoDoItem(tx, caixa.id)).fisico.toString()).toBe("8");
    const lote = await prisma.stockLot.findFirstOrThrow({ where: { itemId: farinha.id } });
    expect([lote.code, lote.supplierName, lote.invoiceId, lote.unitCostCents]).toEqual(["L77", "Distribuidora Doce Ltda", nota.id, 400]);
    const fa = await prisma.stockItem.findUniqueOrThrow({ where: { id: farinha.id } });
    expect([fa.lastCostCents, fa.avgCostCents]).toEqual([400, 400]);
    // não duplica
    await expect(efetivarNota(tx, { id: nota.id, userId: adm.id })).rejects.toThrow(/já deu entrada/i);
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("50");
    // aprendeu: a próxima nota do mesmo fornecedor já traz a caixa ligada
    const n2 = await criarNota(tx, { userId: adm.id, kind: "XML", lida: parseNFeXml(XML("35261012345678000190550010000012351000012346", "1235")) });
    expect((await obterNota(tx, n2.id, true)).linhas[1].itemId).toBe(caixa.id);

    // cancelar uma nota que já entrou: só gestor, e o saldo volta
    await expect(cancelarNota(tx, { id: nota.id, userId: adm.id, motivo: "nota errada", gestor: false })).rejects.toThrow(/só o gestor/i);
    await cancelarNota(tx, { id: nota.id, userId: adm.id, motivo: "nota lançada errada", gestor: true });
    expect((await saldoDoItem(tx, farinha.id)).fisico.toString()).toBe("0");
  });

  it("operador não altera preço da nota; leitura por IA falha com mensagem e nunca inventa", async () => {
    const { adm } = await setup();
    const nota = await criarNota(tx, { userId: adm.id, kind: "XML", lida: parseNFeXml(XML()) });
    const v = await obterNota(tx, nota.id, true);
    await atualizarNota(tx, { id: nota.id, userId: adm.id, gestor: false, linhas: v.linhas.map((l) => ({ id: l.id, unitPriceCents: 1, totalCents: 1 })) });
    expect((await obterNota(tx, nota.id, true)).linhas[0].totalCents).toBe(20000);
    // sem IA ligada (e sem executor): falha clara, nota segue manual
    const off = await lerNotaComIA({ base64: "AAAA", mimeType: "application/pdf" });
    expect(off.readStatus).toBe("FALHOU");
    expect(off.lida).toBeNull();
    // IA devolvendo lixo → falha; devolvendo dúvida → PARCIAL
    expect((await lerNotaComIA({ base64: "AAAA", mimeType: "image/jpeg" }, async () => ({ lines: [] }))).readStatus).toBe("FALHOU");
    const parcial = await lerNotaComIA({ base64: "AAAA", mimeType: "image/jpeg" }, async () => ({ supplierName: "X", supplierCnpj: "12.345.678/0001-90", number: "9", series: "1", accessKey: null, issuedAt: "2026-12-02", total: "10,50", freight: null, discount: null, uncertainFields: ["total"], lines: [{ description: "Chocolate", supplierCode: null, ean: null, quantity: "2", unit: "kg", unitPrice: "5,25", lineTotal: "10,50", lotCode: null, lotExpiry: null, uncertain: false }] }));
    expect(parcial.readStatus).toBe("PARCIAL");
    expect(parcial.lida?.totalCents).toBe(1050);
    expect(parcial.lida?.supplierCnpj).toBe("12345678000190");
  });
});

describe("estoque v2 — perdas e correções", () => {
  it("perda acima do limite espera aprovação; abaixo (ou do Gestor) baixa na hora; aprovar baixa o saldo", async () => {
    const { adm } = await setup();
    const it = await criarItem(tx, { userId: adm.id, name: "Chocolate", type: "INGREDIENTE", unit: "KG", costCents: 5000 });
    await registrarEntrada(tx, { userId: adm.id, linhas: [{ itemId: it.id, quantity: D(10), costCents: 5000 }] });
    const pequena = await registrarPerda(tx, { userId: adm.id, gestor: false, itemId: it.id, quantity: D(1), reason: "QUEDA" }); // R$ 50 < limite padrão R$ 100
    expect(pequena.status).toBe("EFETIVADA");
    expect((await saldoDoItem(tx, it.id)).fisico.toString()).toBe("9");
    const grande = await registrarPerda(tx, { userId: adm.id, gestor: false, itemId: it.id, quantity: D(3), reason: "ERRO_PRODUCAO", note: "queimou" }); // R$ 150
    expect(grande.status).toBe("PENDENTE");
    expect((await saldoDoItem(tx, it.id)).fisico.toString()).toBe("9");
    await expect(resolverPerda(tx, { id: grande.id, userId: adm.id, aprovar: false })).rejects.toThrow(/motivo/i);
    await resolverPerda(tx, { id: grande.id, userId: adm.id, aprovar: true });
    expect((await saldoDoItem(tx, it.id)).fisico.toString()).toBe("6");
    await expect(resolverPerda(tx, { id: grande.id, userId: adm.id, aprovar: true })).rejects.toThrow(/já foi resolvida/i);
    const gestor = await registrarPerda(tx, { userId: adm.id, gestor: true, itemId: it.id, quantity: D(2), reason: "VENCIMENTO" });
    expect(gestor.status).toBe("EFETIVADA");
    await expect(registrarPerda(tx, { userId: adm.id, gestor: true, itemId: it.id, quantity: D(1), reason: "INVENTADO" })).rejects.toThrow(/motivo/i);
    // limite configurável
    await salvarConfig(tx, adm.id, { limitePerdaCents: 100 });
    expect((await registrarPerda(tx, { userId: adm.id, gestor: false, itemId: it.id, quantity: D(1), reason: "QUEBRA" })).status).toBe("PENDENTE");
  });

  it("correção: operador pede, Administração aprova → estorna e lança o certo; o original continua no histórico", async () => {
    const { adm, loc } = await setup();
    const it = await criarItem(tx, { userId: adm.id, name: "Granulado", type: "INGREDIENTE", unit: "KG" });
    await registrarEntrada(tx, { userId: adm.id, linhas: [{ itemId: it.id, quantity: D(10) }] });
    const s = await registrarSaida(tx, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: it.id, quantity: D(5) }] }); // lançou 5, era 2
    const mov = s.criados[0];
    const c = await pedirCorrecao(tx, { userId: adm.id, movementId: mov.id, correctQty: D(2), reason: "Digitei 5 em vez de 2" });
    await expect(pedirCorrecao(tx, { userId: adm.id, movementId: mov.id, correctQty: D(2), reason: "de novo" })).rejects.toThrow(/aguardando/i);
    expect((await saldoDoItem(tx, it.id)).fisico.toString()).toBe("5"); // pedir não muda nada
    await resolverCorrecao(tx, { id: c.id, userId: adm.id, aprovar: true });
    expect((await saldoDoItem(tx, it.id)).fisico.toString()).toBe("8");
    const todos = await prisma.stockMovement.findMany({ where: { itemId: it.id, locationId: loc.id } });
    expect(todos.filter((m) => m.kind === "ESTORNO")).toHaveLength(1);
    expect(todos.some((m) => m.id === mov.id)).toBe(true);
    await expect(resolverCorrecao(tx, { id: c.id, userId: adm.id, aprovar: true })).rejects.toThrow(/já foi resolvido/i);
    // anular (quantidade 0)
    const e = await registrarEntrada(tx, { userId: adm.id, linhas: [{ itemId: it.id, quantity: D(4) }] });
    const c2 = await pedirCorrecao(tx, { userId: adm.id, movementId: e.criados[0].id, correctQty: D(0), reason: "entrada lançada em duplicidade" });
    await resolverCorrecao(tx, { id: c2.id, userId: adm.id, aprovar: true });
    expect((await saldoDoItem(tx, it.id)).fisico.toString()).toBe("8");
    // recusa precisa de motivo
    const f = await registrarSaida(tx, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: it.id, quantity: D(1) }] });
    const c3 = await pedirCorrecao(tx, { userId: adm.id, movementId: f.criados[0].id, correctQty: D(2), reason: "talvez" });
    await expect(resolverCorrecao(tx, { id: c3.id, userId: adm.id, aprovar: false })).rejects.toThrow(/motivo/i);
    await resolverCorrecao(tx, { id: c3.id, userId: adm.id, aprovar: false, nota: "Já conferi: foi 1 mesmo" });
    expect((await saldoDoItem(tx, it.id)).fisico.toString()).toBe("7");
  });
});

describe("estoque v2 — fechamento da baixa diária", () => {
  it("por setor: baixa conclui, sem consumo é fechamento de verdade, reabrir e refazer vira CORRIGIDA", async () => {
    const { adm } = await setup();
    const cozinha = await prisma.stockLocation.create({ data: { name: "Cozinha", isSector: true } });
    const balcao = await prisma.stockLocation.create({ data: { name: "Balcão", isSector: true } });
    const it = await criarItem(tx, { userId: adm.id, name: "Cobertura", type: "INGREDIENTE", unit: "KG" });
    await registrarEntrada(tx, { userId: adm.id, locationId: cozinha.id, linhas: [{ itemId: it.id, quantity: D(10) }] });
    const hoje = isoDia(dataOperacional());

    await confirmarBaixaDiaria(tx, { userId: adm.id, dia: hoje, locationId: cozinha.id, chave: "baixa-coz-0001", linhas: [{ itemId: it.id, quantity: D(2) }] });
    await marcarSemConsumo(tx, { userId: adm.id, dia: hoje, locationId: balcao.id });
    let p = await painelDeFechamento(tx, hoje);
    expect(p.setores.find((s) => s.nome === "Cozinha")?.status).toBe("CONCLUIDA");
    expect(p.setores.find((s) => s.nome === "Cozinha")?.itens).toBe(1);
    expect(p.setores.find((s) => s.nome === "Balcão")?.status).toBe("SEM_MOVIMENTACAO");
    expect(await prisma.stockMovement.count({ where: { locationId: balcao.id } })).toBe(0); // sem baixa fictícia
    await expect(marcarSemConsumo(tx, { userId: adm.id, dia: hoje, locationId: cozinha.id })).rejects.toThrow(/já tem baixa/i);
    await expect(confirmarBaixaDiaria(tx, { userId: adm.id, dia: hoje, locationId: balcao.id, linhas: [{ itemId: it.id, quantity: D(1) }] })).rejects.toThrow(/sem consumo/i);
    // não baixa duas vezes o mesmo item no mesmo setor
    await expect(confirmarBaixaDiaria(tx, { userId: adm.id, dia: hoje, locationId: cozinha.id, chave: "baixa-coz-0002", linhas: [{ itemId: it.id, quantity: D(1) }] })).rejects.toThrow(/já existe baixa diária/i);

    await reabrirBaixaDiaria(tx, { userId: adm.id, dia: hoje, locationId: cozinha.id, motivo: "faltou lançar a cobertura" });
    p = await painelDeFechamento(tx, hoje);
    expect(p.setores.find((s) => s.nome === "Cozinha")?.status).toBe("EM_PREENCHIMENTO");
    expect((await saldoDoItem(tx, it.id)).fisico.toString()).toBe("10");
    await confirmarBaixaDiaria(tx, { userId: adm.id, dia: hoje, locationId: cozinha.id, chave: "baixa-coz-0003", linhas: [{ itemId: it.id, quantity: D(3) }] });
    p = await painelDeFechamento(tx, hoje);
    expect(p.setores.find((s) => s.nome === "Cozinha")?.status).toBe("CORRIGIDA");
    expect((await saldoDoItem(tx, it.id)).fisico.toString()).toBe("7");
    expect((await baixaDoDia(tx, hoje, cozinha.id)).fechamentos[0].status).toBe("CORRIGIDA");
  });

  it("rascunho continua de onde parou e some quando a baixa é confirmada", async () => {
    const { adm } = await setup();
    const it = await criarItem(tx, { userId: adm.id, name: "Creme", type: "INGREDIENTE", unit: "KG" });
    await registrarEntrada(tx, { userId: adm.id, linhas: [{ itemId: it.id, quantity: D(5) }] });
    const loc = await localPadrao(tx);
    const hoje = isoDia(dataOperacional());
    const scope = `${hoje}|${loc.id}`;
    await salvarRascunho(tx, { userId: adm.id, kind: "BAIXA_DIARIA", scope, payload: { linhas: [{ itemId: it.id, quantity: "1" }] } });
    await salvarRascunho(tx, { userId: adm.id, kind: "BAIXA_DIARIA", scope, payload: { linhas: [{ itemId: it.id, quantity: "2" }] } });
    expect(((await lerRascunho(tx, { userId: adm.id, kind: "BAIXA_DIARIA", scope }))!.payload as any).linhas[0].quantity).toBe("2");
    await confirmarBaixaDiaria(tx, { userId: adm.id, dia: hoje, locationId: loc.id, chave: "baixa-rasc-001", linhas: [{ itemId: it.id, quantity: D(2) }] });
    expect(await lerRascunho(tx, { userId: adm.id, kind: "BAIXA_DIARIA", scope })).toBeNull();
  });
});

describe("estoque v2 — lotes abertos, notificações, extrato e painel", () => {
  it("embalagem aberta: sublote com validade efetiva = a menor; FEFO usa o sublote antes", async () => {
    const { adm } = await setup();
    const it = await criarItem(tx, { userId: adm.id, name: "Creme de leite", type: "INGREDIENTE", unit: "UN", trackLots: true });
    await prisma.stockItem.update({ where: { id: it.id }, data: { shelfLifeAfterOpeningDays: 3 } });
    await registrarEntrada(tx, { userId: adm.id, linhas: [{ itemId: it.id, quantity: D(10), lotCode: "CL1", expiresAt: dia(60) }] });
    const lote = await prisma.stockLot.findFirstOrThrow({ where: { itemId: it.id, code: "CL1" } });
    const r = await abrirEmbalagem(tx, { userId: adm.id, lotId: lote.id, quantity: D(1) });
    expect(r.code).toBe("CL1-A1");
    expect(r.validadeEfetiva).toBe(isoDia(dia(3)));
    expect((await saldoDoItem(tx, it.id)).fisico.toString()).toBe("10"); // total não muda
    await registrarSaida(tx, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: it.id, quantity: D(1) }] });
    const sub = await prisma.stockLot.findFirstOrThrow({ where: { itemId: it.id, code: "CL1-A1" } });
    const saldoSub = await prisma.stockMovement.aggregate({ where: { lotId: sub.id }, _sum: { quantity: true } });
    expect(saldoSub._sum.quantity?.toString()).toBe("0"); // saiu o aberto primeiro
    await expect(abrirEmbalagem(tx, { userId: adm.id, lotId: lote.id, quantity: D(1), dias: 0 })).rejects.toThrow(/validade depois de aberto|prazo/i);
  });

  it("notificações: baixo estoque, validade por marco, baixa pendente; ler some das não lidas e piorar gera nova", async () => {
    const { adm } = await setup();
    const it = await criarItem(tx, { userId: adm.id, name: "Leite condensado", type: "INGREDIENTE", unit: "UN", minQty: D(5), trackLots: true });
    await registrarEntrada(tx, { userId: adm.id, linhas: [{ itemId: it.id, quantity: D(4), lotCode: "LC1", expiresAt: dia(6) }] });
    let n = await listarNotificacoes(tx, { userId: adm.id, gestor: true });
    const tipos = n.notificacoes.map((x) => x.key.split(":")[0]);
    expect(tipos).toContain("EST");
    expect(n.notificacoes.find((x) => x.key.startsWith("VAL:"))?.key).toMatch(/:7$/); // 6 dias → marco de 7
    const naoLidas = n.naoLidas;
    await marcarLidas(tx, adm.id, [n.notificacoes[0].key]);
    n = await listarNotificacoes(tx, { userId: adm.id, gestor: true });
    expect(n.naoLidas).toBe(naoLidas - 1);
    // zera o estoque: a situação muda → aviso novo (chave diferente)
    await registrarSaida(tx, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: it.id, quantity: D(4) }] });
    n = await listarNotificacoes(tx, { userId: adm.id, gestor: true });
    expect(n.notificacoes.some((x) => x.key === `EST:SEM_ESTOQUE:${it.id}` && !x.lida)).toBe(true);
    // operador não recebe avisos de gestão
    const op = await listarNotificacoes(tx, { userId: adm.id, gestor: false });
    expect(op.notificacoes.every((x) => !["CORRECAO", "PERDA", "CADASTRO", "PRECO", "INVENTARIO"].includes(x.tipo))).toBe(true);
  });

  it("extrato: saldo anterior e posterior de cada movimento, e filtros", async () => {
    const { adm } = await setup();
    const it = await criarItem(tx, { userId: adm.id, name: "Manteiga", type: "INGREDIENTE", unit: "KG" });
    await registrarEntrada(tx, { userId: adm.id, linhas: [{ itemId: it.id, quantity: D(10) }] });
    await registrarSaida(tx, { userId: adm.id, reason: "USO_AVULSO", linhas: [{ itemId: it.id, quantity: D(3) }] });
    await registrarSaida(tx, { userId: adm.id, reason: "PERDA", linhas: [{ itemId: it.id, quantity: D(1) }] });
    const e = await extratoDoItem(tx, { itemId: it.id }, true);
    expect(e.saldoAtual).toBe("6");
    expect(e.linhas.map((l) => [l.saldoAnterior, l.saldoPosterior])).toEqual([["7", "6"], ["10", "7"], ["0", "10"]]);
    expect((await extratoDoItem(tx, { itemId: it.id, tipo: "ENTRADA" }, false)).linhas).toHaveLength(1);
  });

  it("painel da Administração junta indicadores com link pra cada lista; configurações validam", async () => {
    const { adm } = await setup();
    const it = await criarItem(tx, { userId: adm.id, name: "Ovos", type: "INGREDIENTE", unit: "UN", minQty: D(10), costCents: 100 });
    await registrarEntrada(tx, { userId: adm.id, linhas: [{ itemId: it.id, quantity: D(4), costCents: 100 }] });
    const p = await painelAdmin(tx, {});
    expect(p.indicadores.baixos.valor).toBe(1);
    expect(p.indicadores.valorEstoqueCents.valor).toBe(400);
    expect(p.indicadores.baixos.href).toContain("situacao=BAIXO");
    expect(p.atencao[0].nome).toBe("Ovos");
    expect((await lerConfig(tx)).diasAlertaValidade).toEqual([30, 15, 7, 3, 1, 0]);
    await expect(salvarConfig(tx, adm.id, { fechamentoHora: "25:00" })).rejects.toThrow(/horário/i);
    const c = await salvarConfig(tx, adm.id, { diasAlertaValidade: [10, 2], fechamentoHora: "17:30" });
    expect([c.diasAlertaValidade, c.fechamentoHora]).toEqual([[10, 2], "17:30"]);
  });
});
