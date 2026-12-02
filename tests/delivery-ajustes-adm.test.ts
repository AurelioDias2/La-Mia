import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { readFileSync } from "node:fs";
import { lerRelatoriosSiteDoDia } from "../lib/delivery-leitura-relatorio";
import { resumoDetalhadoDoDia } from "../lib/delivery-resumo-dia";
import { docResumoDia } from "../lib/exportacao-resumo-dia";
import { interpretarRelatorioSite, conferirRelatorioSite } from "../lib/relatorio-site-ia";
import { registrarReenvio } from "../lib/delivery-ocorrencias";
import { criarRota } from "../lib/delivery-pedidos";
import { docRelatorioMotoboy } from "../lib/exportacao-relatorios";
import { paraTexto } from "../lib/exportacao";
import { criarBairro, criarMotoboy, excluirMotoboySemMovimento } from "../lib/delivery-cadastros";
import { alterarValorEntrega, aprovarTodosPedidos, cancelarPedido, registrarPedido } from "../lib/delivery-pedidos";
import { anexarExtratoMaquininha, calcularMotoboyDoExpediente, encerrarExpediente, fecharMotoboy, listarDias, resumoGeral } from "../lib/delivery-fechamento";
import { fecharCaixa } from "../lib/delivery-caixa";
import { criarSolicitacao, listarSolicitacoes, resolverSolicitacao } from "../lib/delivery-solicitacoes";
import { analisarPeriodo } from "../lib/delivery-analises";
import { relatorioMotoboy } from "../lib/delivery-relatorio-motoboy";
import { rotuloMotivo } from "../lib/comanda-campos";
import { AJUDA_COMBUSTIVEL_CENTS } from "../lib/delivery-regras";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
let n = 0;
const HOJE = new Date(Date.UTC(2026, 11, 1));
type K = "COMANDA" | "CAIXA_ABERTURA" | "CAIXA_FECHAMENTO" | "RELATORIO_SITE" | "EXTRATO_MAQUININHA";
const foto = async (u: string, kind: K) => (await salvarEvidencia(prisma, { kind, data: Buffer.concat([JPEG, Buffer.from(String(++n))]), uploadedById: u })).id;

async function cenario() {
  const adm = await criarDiretor();
  const atendente = await criarDiretor();
  const ze = await criarMotoboy(prisma, adm.id, { fullName: "Zé", modality: "FIXO" });
  const beto = await criarMotoboy(prisma, adm.id, { fullName: "Beto", modality: "FIXO" });
  const farol = await criarBairro(prisma, adm.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
  const shift = await abrirExpediente(prisma, { userId: atendente.id, businessDate: HOJE, openingCashCents: 5000, evidenceId: await foto(atendente.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id, beto.id] });
  const pedir = async (motoboyId: string, typedFeeCents: number | null, numero: string) =>
    registrarPedido(prisma, { userId: atendente.id, shiftId: shift.id, motoboyId, neighborhoodId: farol.id, source: "IFOOD", evidenceId: await foto(atendente.id, "COMANDA"), orderNumber: numero, customerName: "Maria", typedFeeCents });
  return { adm, atendente, ze, beto, farol, shift, pedir };
}

const fechar = (c: Awaited<ReturnType<typeof cenario>>, motoboyId: string, reportedCents: number, extra: Record<string, unknown> = {}) =>
  fecharMotoboy(prisma, { userId: c.atendente.id, shiftId: c.shift.id, motoboyId, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents, ...extra } as any);

describe("ajuda de combustível (R$ 20 por dia trabalhado)", () => {
  beforeEach(resetDb);

  it("entra no total de quem trabalhou, congela no fechamento e não entra pra quem não trabalhou", async () => {
    const c = await cenario();
    await c.pedir(c.ze.id, null, "1");
    expect(AJUDA_COMBUSTIVEL_CENTS).toBe(2000);
    expect((await calcularMotoboyDoExpediente(prisma, c.shift.id, c.ze.id)).ajudaCombustivelCents).toBe(2000);
    expect((await calcularMotoboyDoExpediente(prisma, c.shift.id, c.beto.id)).ajudaCombustivelCents).toBe(0);

    const f = await fechar(c, c.ze.id, 800 + 2000);
    expect(f).toMatchObject({ fuelAidCents: 2000, calculatedCents: 2800, divergenceCents: 0 });
    // quem só fez entregas do site próprio também trabalhou
    const fb = await fechar(c, c.beto.id, 3000 + 2000, { siteCount: 2, siteFeesCents: 3000, semEntregasSite: false, siteReportEvidenceId: await foto(c.atendente.id, "RELATORIO_SITE") });
    expect(fb).toMatchObject({ fuelAidCents: 2000, calculatedCents: 5000 });

    const rel = await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: HOJE, ate: HOJE, comPagamentos: false });
    expect(rel.totais).toMatchObject({ ajudaCombustivelCents: 2000, diasTrabalhados: 1, totalCents: 2800 });
    const a = await analisarPeriodo(prisma, HOJE, HOJE);
    expect(a.motoboys.find((m) => m.nome === "Zé")).toMatchObject({ ajudaCombustivelCents: 2000, totalCents: 2800 });
    expect(a.totais.ajudaCombustivelCents).toBe(4000);
  });
});

describe("aprovar todas as entregas", () => {
  beforeEach(resetDb);

  it("aprova de uma vez as pendentes, registra e não repete", async () => {
    const c = await cenario();
    await c.pedir(c.ze.id, 1000, "1"); // diferente da tabela → pendente
    await c.pedir(c.beto.id, 900, "2");
    await c.pedir(c.ze.id, null, "3"); // sem leitura da foto (IA) também espera conferência
    const r = await aprovarTodosPedidos(prisma, { userId: c.adm.id, shiftId: c.shift.id });
    expect(r.aprovados).toBe(3);
    expect(await prisma.deliveryOrder.count({ where: { shiftId: c.shift.id, reviewStatus: "PENDENTE" } })).toBe(0);
    expect(await prisma.deliveryOrder.count({ where: { shiftId: c.shift.id, reviewStatus: "APROVADO", reviewedById: c.adm.id } })).toBe(3);
    await expect(aprovarTodosPedidos(prisma, { userId: c.adm.id, shiftId: c.shift.id })).rejects.toMatchObject({ codigo: "SEM_PENDENCIA" });
    expect(await prisma.auditLog.count({ where: { action: "DELIVERY_ORDERS_APPROVED_ALL" } })).toBe(1);
  });
});

describe("alterar o valor da entrega (Administração)", () => {
  beforeEach(resetDb);

  it("muda o valor, marca como conferida e guarda o antigo no histórico", async () => {
    const c = await cenario();
    const p = await c.pedir(c.ze.id, 1000, "1");
    const up = await alterarValorEntrega(prisma, { userId: c.adm.id, orderId: p.id, valueCents: 1200, reason: "Motoboy mostrou na foto" });
    expect(up).toMatchObject({ internalFeeCents: 1200, reviewStatus: "APROVADO", feeProvisional: false });
    expect(up.reviewReasons.map(rotuloMotivo).join(" ").replace(/\u00a0/g, " ")).toContain("R$ 10,00 → R$ 12,00");
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "DELIVERY_ORDER_FEE_CHANGED", targetId: p.id } });
    expect(log.metadata).toMatchObject({ antesCents: 1000, depoisCents: 1200 });
    await expect(alterarValorEntrega(prisma, { userId: c.adm.id, orderId: p.id, valueCents: 1200 })).rejects.toMatchObject({ codigo: "SEM_MUDANCA" });
    await expect(alterarValorEntrega(prisma, { userId: c.adm.id, orderId: p.id, valueCents: -5 })).rejects.toMatchObject({ codigo: "VALOR_INVALIDO" });
    await cancelarPedido(prisma, { userId: c.adm.id, orderId: p.id, reason: "lançado por engano" });
    await expect(alterarValorEntrega(prisma, { userId: c.adm.id, orderId: p.id, valueCents: 900 })).rejects.toMatchObject({ codigo: "JA_CANCELADO" });
  });

  it("se o motoboy já foi fechado, o total congelado é refeito e a diferença aparece na divergência", async () => {
    const c = await cenario();
    const p = await c.pedir(c.ze.id, 1000, "1");
    const f = await fechar(c, c.ze.id, 1000 + 2000);
    expect(f.divergenceCents).toBe(0);
    await alterarValorEntrega(prisma, { userId: c.adm.id, orderId: p.id, valueCents: 1500 });
    const depois = await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } });
    expect(depois).toMatchObject({ ifoodFeesCents: 1500, calculatedCents: 3500, reportedCents: 3000, divergenceCents: -500, fuelAidCents: 2000 });
    expect(depois.divergenceReason).toContain("alterado pela Administração");
  });
});

describe("pedido da equipe para alterar a taxa", () => {
  beforeEach(resetDb);

  it("guarda o valor lançado, o que o motoboy diz e a foto; aprovar muda o valor; recusar não mexe", async () => {
    const c = await cenario();
    const p = await c.pedir(c.ze.id, 800, "1");
    await expect(criarSolicitacao(prisma, { userId: c.atendente.id, kind: "ALTERAR_TAXA", targetId: p.id, message: "O motoboy disse outro valor" })).rejects.toMatchObject({ codigo: "VALOR_INVALIDO" });
    await expect(criarSolicitacao(prisma, { userId: c.atendente.id, kind: "ALTERAR_TAXA", targetId: p.id, message: "O motoboy disse outro valor", requestedCents: 800 })).rejects.toMatchObject({ codigo: "SEM_MUDANCA" });
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "ALTERAR_TAXA", targetId: p.id, message: "O motoboy disse que a taxa é 10", requestedCents: 1000 });
    expect(s).toMatchObject({ currentCents: 800, requestedCents: 1000, evidenceId: p.evidenceId });
    expect(s.summary.replace(/\u00a0/g, " ")).toContain("o motoboy diz que o valor certo é R$ 10,00");
    const lista = await listarSolicitacoes(prisma, { somentePendentes: true });
    expect(lista[0]).toMatchObject({ rotulo: "Alterar valor da entrega", currentCents: 800, requestedCents: 1000 });

    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "RECUSAR", note: "Conferi a foto: o valor está certo" });
    expect((await prisma.deliveryOrder.findUniqueOrThrow({ where: { id: p.id } })).internalFeeCents).toBe(800);

    const s2 = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "ALTERAR_TAXA", targetId: p.id, message: "Ele mostrou o app: é 10", requestedCents: 1000 });
    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: s2.id, decisao: "APROVAR" });
    expect(await prisma.deliveryOrder.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ internalFeeCents: 1000, reviewStatus: "APROVADO" });
    expect((await prisma.deliveryChangeRequest.findUniqueOrThrow({ where: { id: s2.id } })).status).toBe("APROVADA");
  });

  it("se a entrega já foi cancelada, a aprovação falha e o pedido continua pendente", async () => {
    const c = await cenario();
    const p = await c.pedir(c.ze.id, 800, "1");
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "ALTERAR_TAXA", targetId: p.id, message: "Valor certo é outro", requestedCents: 1000 });
    await cancelarPedido(prisma, { userId: c.adm.id, orderId: p.id, reason: "lançado em duplicidade" });
    await expect(resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "APROVAR" })).rejects.toMatchObject({ codigo: "JA_CANCELADO" });
    expect((await prisma.deliveryChangeRequest.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("PENDENTE");
  });
});

describe("anexar o extrato da maquininha depois do fechamento", () => {
  beforeEach(resetDb);

  it("a Administração anexa a foto e o total depois, mesmo com o dia encerrado; fica no histórico e nas Análises", async () => {
    const c = await cenario();
    await c.pedir(c.ze.id, null, "1");
    const f = await fechar(c, c.ze.id, 800 + 2000); // foi pra casa: sem extrato ainda
    expect(f.cardReportEvidenceId).toBeNull();
    await fecharCaixa(prisma, { userId: c.atendente.id, shiftId: c.shift.id, countedCents: 5000, evidenceId: await foto(c.atendente.id, "CAIXA_FECHAMENTO") });
    await encerrarExpediente(prisma, { userId: c.atendente.id, shiftId: c.shift.id, confirmarPendencias: true, note: "Beto não trabalhou, extrato do Zé chega depois" });

    // foto de outro tipo ou sem valor: recusa
    await expect(anexarExtratoMaquininha(prisma, { userId: c.adm.id, closingId: f.id, cardTotalCents: 15000, evidenceId: await foto(c.adm.id, "COMANDA") })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    await expect(anexarExtratoMaquininha(prisma, { userId: c.adm.id, closingId: f.id, cardTotalCents: 0, evidenceId: await foto(c.adm.id, "EXTRATO_MAQUININHA") })).rejects.toMatchObject({ codigo: "VALOR_INVALIDO" });

    const evId = await foto(c.adm.id, "EXTRATO_MAQUININHA");
    const up = await anexarExtratoMaquininha(prisma, { userId: c.adm.id, closingId: f.id, cardTotalCents: 15000, evidenceId: evId });
    expect(up).toMatchObject({ cardTotalCents: 15000, cardReportEvidenceId: evId, calculatedCents: 2800 }); // não muda o que o motoboy ganha
    expect((await analisarPeriodo(prisma, HOJE, HOJE)).totais.cartaoCents).toBe(15000);
    const dias = await listarDias(prisma);
    expect(dias[0].fechamentos).toEqual([expect.objectContaining({ id: f.id, motoboy: "Zé", cartaoCents: 15000, temExtrato: true })]);

    // troca: a anterior fica registrada
    const ev2 = await foto(c.adm.id, "EXTRATO_MAQUININHA");
    await anexarExtratoMaquininha(prisma, { userId: c.adm.id, closingId: f.id, cardTotalCents: 16000, evidenceId: ev2 });
    const logs = await prisma.auditLog.findMany({ where: { action: "MOTOBOY_CARD_REPORT_ATTACHED", targetId: f.id }, orderBy: { createdAt: "asc" } });
    expect(logs).toHaveLength(2);
    expect(logs[1].metadata).toMatchObject({ anteriorCents: 15000, fotoAnterior: evId });
  });
});

describe("motoboy repetido", () => {
  beforeEach(resetDb);

  it("não deixa cadastrar o mesmo nome de novo; a Administração exclui só quem não tem nenhum lançamento", async () => {
    const c = await cenario();
    const marcio = await criarMotoboy(prisma, c.adm.id, { fullName: "Márcio", modality: "FIXO" });
    await expect(criarMotoboy(prisma, c.adm.id, { fullName: "marcio", modality: "FIXO" })).rejects.toMatchObject({ codigo: "MOTOBOY_DUPLICADO" });
    await expect(criarMotoboy(prisma, c.adm.id, { fullName: "Zé", modality: "FIXO" })).rejects.toMatchObject({ codigo: "MOTOBOY_DUPLICADO" });

    // o repetido (sem nada) é excluído, inclusive da lista do dia onde foi incluído
    await prisma.deliveryShiftMotoboy.create({ data: { shiftId: c.shift.id, motoboyId: marcio.id, addedById: c.adm.id } });
    expect(await excluirMotoboySemMovimento(prisma, { userId: c.adm.id, motoboyId: marcio.id })).toEqual({ nome: "Márcio" });
    expect(await prisma.motoboy.findUnique({ where: { id: marcio.id } })).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: "MOTOBOY_DELETED" } })).toBe(1);

    // quem tem entrega não pode ser excluído
    await c.pedir(c.ze.id, null, "1");
    await expect(excluirMotoboySemMovimento(prisma, { userId: c.adm.id, motoboyId: c.ze.id })).rejects.toMatchObject({ codigo: "MOTOBOY_COM_HISTORICO" });
    expect(await prisma.motoboy.findUnique({ where: { id: c.ze.id } })).not.toBeNull();
  });
});

describe("relatório completo: ajuda retroativa e ocorrências", () => {
  beforeEach(resetDb);

  it("fechamento feito antes da ajuda ganha os R$ 20 (migration) sem mudar a divergência; dia aberto já conta nas análises", async () => {
    const c = await cenario();
    await c.pedir(c.ze.id, null, "1");
    await c.pedir(c.beto.id, null, "2"); // Beto trabalhou e ainda não fechou
    const f = await fechar(c, c.ze.id, 800 + 2000);
    // simula o fechamento antigo (antes da ajuda existir)
    await prisma.motoboyClosing.update({ where: { id: f.id }, data: { fuelAidCents: 0, calculatedCents: 800, reportedCents: 800 } });

    const sql = readFileSync("prisma/migrations/20261204010000_delivery_ajuda_combustivel_retroativa/migration.sql", "utf8");
    await prisma.$executeRawUnsafe(sql);
    const depois = await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } });
    expect(depois).toMatchObject({ fuelAidCents: 2000, calculatedCents: 2800, reportedCents: 2800, divergenceCents: 0 });
    expect(depois.notes).toContain("Ajuda de combustível");
    // rodar de novo não duplica
    await prisma.$executeRawUnsafe(sql);
    expect((await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } })).fuelAidCents).toBe(2000);

    const a = await analisarPeriodo(prisma, HOJE, HOJE);
    expect(a.motoboys.find((m) => m.nome === "Zé")).toMatchObject({ ajudaCombustivelCents: 2000, totalCents: 2800 });
    // Beto ainda não fechou, mas o dia trabalhado já leva a ajuda (bate com o relatório dele)
    const rel = await relatorioMotoboy(prisma, { motoboyId: c.beto.id, de: HOJE, ate: HOJE, comPagamentos: false });
    expect(a.motoboys.find((m) => m.nome === "Beto")).toMatchObject({ ajudaCombustivelCents: 2000, totalCents: rel.totais.totalCents });
    expect(a.porDia[0].totalCents).toBe(a.totais.totalCents);
  });

  it("relatório do motoboy explica se teve erro, prejuízo, quem errou, cookies e traz a foto da comanda reenviada", async () => {
    const c = await cenario();
    await c.pedir(c.ze.id, null, "1");
    const semErro = docRelatorioMotoboy(await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: HOJE, ate: HOJE, comPagamentos: false }));
    expect(paraTexto(semErro)).toContain("Nenhum pedido errado");

    const rota = await criarRota(prisma, { userId: c.atendente.id, shiftId: c.shift.id, motoboyId: c.ze.id });
    const evId = await foto(c.atendente.id, "COMANDA_REENVIO" as any);
    await registrarReenvio(prisma, {
      userId: c.atendente.id, shiftId: c.shift.id, origin: "IFOOD", originalOrderNumber: "9", motoboyId: c.ze.id, originalMotoboyId: c.beto.id, routeId: rota.id, errorType: "SABOR_INCORRETO",
      description: "Foram 2 Red Ninho no lugar de Tradicional", sector: "Pronta Entrega", involvedName: "Ana", reentregaFeeCents: 800, comandaDeliveryFeeCents: 800, evidenceId: evId,
      products: [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1600 }],
    } as any);

    const rel = await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: HOJE, ate: HOJE, comPagamentos: false });
    expect(rel.ocorrencias).toHaveLength(1);
    expect(rel.ocorrencias[0]).toMatchObject({ prejuizoCents: 4000, envolvido: "Ana", evidenceId: evId });
    // quem não fez o reenvio não leva a ocorrência
    expect((await relatorioMotoboy(prisma, { motoboyId: c.beto.id, de: HOJE, ate: HOJE, comPagamentos: false })).ocorrencias).toHaveLength(0);

    const doc = docRelatorioMotoboy(rel);
    const txt = paraTexto(doc).replace(/\u00a0/g, " ");
    expect(txt).toContain("1 pedido errado");
    expect(txt).toContain("Quem errou o pedido");
    expect(txt).toContain("Ana");
    expect(txt).toContain("2× Red Ninho");
    expect(txt).toContain("R$ 40,00");
    const fotos = doc.secoes.filter((x) => x.tipo === "fotos").flatMap((x) => (x as any).itens);
    expect(fotos.some((i: any) => i.evidenceId === evId && i.legenda.includes("Red Ninho"))).toBe(true);
  });
});

describe("leitura da foto do relatório do site", () => {
  beforeEach(resetDb);

  it("interpreta a resposta da IA e compara com o digitado", () => {
    expect(interpretarRelatorioSite({ deliveryCount: 3, totalFees: "R$ 30,00", totalWasPrinted: true, courierName: null, photoQuality: "boa" })).toMatchObject({ status: "LIDO", entregas: 3, totalCents: 3000 });
    expect(interpretarRelatorioSite({ deliveryCount: null, totalFees: "30,00", totalWasPrinted: false, courierName: null, photoQuality: "ruim" }).status).toBe("PARCIAL");
    expect(interpretarRelatorioSite("lixo").status).toBe("FALHOU");
    const lida = interpretarRelatorioSite({ deliveryCount: 3, totalFees: "30,00", totalWasPrinted: true, courierName: null, photoQuality: "boa" });
    expect(conferirRelatorioSite({ count: 3, cents: 3000, temFoto: true }, lida).estado).toBe("CONFERE");
    expect(conferirRelatorioSite({ count: 3, cents: 3500, temFoto: true }, lida)).toMatchObject({ estado: "DIFERENTE", diferencaCents: 500 });
    expect(conferirRelatorioSite({ count: 3, cents: 3000, temFoto: false }, null).estado).toBe("SEM_FOTO");
    expect(conferirRelatorioSite({ count: 3, cents: 3000, temFoto: true }, null).estado).toBe("NAO_LIDO");
  });

  it("o Relatório do dia mostra, por motoboy, iFood, site digitado e o que a foto mostra (confere ou diferente), sem foto das comandas a analisar", async () => {
    const c = await cenario();
    await c.pedir(c.ze.id, 1200, "1"); // valor diferente da tabela → vai pra "analisar"
    await c.pedir(c.beto.id, null, "2");
    const fotoSiteZe = await foto(c.atendente.id, "RELATORIO_SITE");
    const fotoSiteBeto = await foto(c.atendente.id, "RELATORIO_SITE");
    await fechar(c, c.ze.id, 1200 + 3000 + 2000, { siteCount: 3, siteFeesCents: 3000, semEntregasSite: false, siteReportEvidenceId: fotoSiteZe });
    await fechar(c, c.beto.id, 800 + 4000 + 2000, { siteCount: 5, siteFeesCents: 4000, semEntregasSite: false, siteReportEvidenceId: fotoSiteBeto });

    let chamadas = 0;
    const executor = async (img: { base64: string }) => {
      chamadas++;
      // a foto do Zé mostra o mesmo que foi digitado; a do Beto mostra menos
      const zé = Buffer.from(img.base64, "base64").equals(Buffer.from((await prisma.evidence.findUniqueOrThrow({ where: { id: fotoSiteZe } })).data));
      return zé ? { deliveryCount: 3, totalFees: "R$ 30,00", totalWasPrinted: true, courierName: "Zé", photoQuality: "boa" } : { deliveryCount: 4, totalFees: "R$ 32,00", totalWasPrinted: true, courierName: null, photoQuality: "boa" };
    };
    expect(await lerRelatoriosSiteDoDia(prisma, c.shift.id, executor as any)).toEqual({ lidos: 2 });
    expect(await lerRelatoriosSiteDoDia(prisma, c.shift.id, executor as any)).toEqual({ lidos: 0 }); // já lidas: não paga de novo
    expect(chamadas).toBe(2);

    const doc = docResumoDia(await resumoDetalhadoDoDia(prisma, c.shift.id));
    const txt = paraTexto(doc).replace(/\u00a0/g, " ");
    expect(txt).toContain("CONFERE: 3 entregas · R$ 30,00");
    expect(txt).toContain("DIFERENTE: a foto mostra 4 entregas · R$ 32,00 (digitado a mais: R$ 8,00, 1 entrega(s) de diferença) — VALOR CORRETO para o motoboy segundo a foto: R$ 32,00");
    expect(txt).toContain("Atenção: relatório do site");
    expect(txt).toContain("Entregas iFood (1)");
    const fotos = doc.secoes.filter((x) => x.tipo === "fotos");
    expect(fotos.map((x) => x.titulo)).not.toContain("Fotos dos valores para analisar");
    const site = fotos.find((x) => x.titulo?.startsWith("Fotos do relatório do site")) as any;
    expect(site.itens.map((i: any) => i.evidenceId).sort()).toEqual([fotoSiteZe, fotoSiteBeto].sort());
    // a tabela dos valores para analisar continua (só sem as fotos)
    expect(txt).toContain("Valores para analisar");
  });
});

describe("corrigir o valor do site (foto diferente do digitado)", () => {
  beforeEach(resetDb);

  it("a equipe pede com o valor correto e o motivo; a Administração aprova (refaz o total) ou recusa", async () => {
    const c = await cenario();
    await c.pedir(c.ze.id, null, "1");
    const fotoSite = await foto(c.atendente.id, "RELATORIO_SITE");
    const f = await fechar(c, c.ze.id, 800 + 3500 + 2000, { siteCount: 4, siteFeesCents: 3500, semEntregasSite: false, siteReportEvidenceId: fotoSite });
    expect(f).toMatchObject({ calculatedCents: 6300, divergenceCents: 0 });
    await lerRelatoriosSiteDoDia(prisma, c.shift.id, (async () => ({ deliveryCount: 3, totalFees: "R$ 30,00", totalWasPrinted: true, courierName: null, photoQuality: "boa" })) as any);

    // aparece como divergente no fechamento, já com o valor correto sugerido pela foto
    const g = await resumoGeral(prisma, c.shift.id);
    const linha = g.motoboys.find((m) => m.nome === "Zé")!;
    expect(linha.conferenciaSite).toMatchObject({ estado: "DIFERENTE", diferencaCents: 500, leitura: { totalCents: 3000, entregas: 3 } });

    await expect(criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CORRIGIR_SITE", targetId: f.id, message: "ok", requestedCents: 3000 })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CORRIGIR_SITE", targetId: f.id, message: "Digitei errado", requestedCents: 3500 })).rejects.toMatchObject({ codigo: "SEM_MUDANCA" });
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CORRIGIR_SITE", targetId: f.id, message: "Digitei R$ 35 por engano, o relatório mostra R$ 30", requestedCents: 3000, requestedCount: 3 });
    expect(s).toMatchObject({ currentCents: 3500, requestedCents: 3000, requestedCount: 3, evidenceId: fotoSite });
    expect(s.summary.replace(/\u00a0/g, " ")).toContain("a foto mostra R$ 30,00");
    expect((await resumoGeral(prisma, c.shift.id)).motoboys.find((m) => m.nome === "Zé")!.correcaoSitePendente).toBe(true);
    await expect(criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CORRIGIR_SITE", targetId: f.id, message: "de novo", requestedCents: 3000 })).rejects.toMatchObject({ codigo: "SOLICITACAO_JA_ENVIADA" });

    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "APROVAR" });
    const depois = await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } });
    // total refeito (−R$ 5); o que o motoboy informou continua e a diferença aparece, com motivo
    expect(depois).toMatchObject({ siteFeesCents: 3000, siteCount: 3, calculatedCents: 5800, reportedCents: 6300, divergenceCents: 500 });
    expect(depois.divergenceReason).toContain("corrigido pela Administração");
    expect((await resumoGeral(prisma, c.shift.id)).motoboys.find((m) => m.nome === "Zé")!.conferenciaSite?.estado).toBe("CONFERE");
    expect(await prisma.auditLog.count({ where: { action: "MOTOBOY_CLOSING_SITE_CORRECTED" } })).toBe(1);

    // recusar não muda nada
    const s2 = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CORRIGIR_SITE", targetId: f.id, message: "Mudar de novo", requestedCents: 2000 });
    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: s2.id, decisao: "RECUSAR", note: "A foto mostra R$ 30" });
    expect((await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } })).siteFeesCents).toBe(3000);
  });
});
