import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { criarRota, registrarPedido } from "../lib/delivery-pedidos";
import { fecharCaixa, registrarMovimento, saldoDoCaixa } from "../lib/delivery-caixa";
import { anularFechamento, apagarExpedienteDeTeste, encerrarExpediente, fecharMotoboy, listarDias, reabrirExpediente, resumoGeral } from "../lib/delivery-fechamento";
import { criarMaquininha, devolverMaquininha, entregarMaquininha } from "../lib/delivery-maquininhas";
import { relatorioMotoboy } from "../lib/delivery-relatorio-motoboy";
import { analisarPeriodo } from "../lib/delivery-analises";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const HOJE = new Date(Date.UTC(2026, 11, 1));
type K = "COMANDA" | "CAIXA_ABERTURA" | "CAIXA_MOVIMENTO" | "RELATORIO_SITE" | "EXTRATO_MAQUININHA" | "CAIXA_FECHAMENTO";
const foto = async (u: string, kind: K) => (await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: u })).id;

async function cenario() {
  const u = await criarDiretor();
  const ze = await criarMotoboy(prisma, u.id, { fullName: "Zé", modality: "FIXO" });
  const farol = await criarBairro(prisma, u.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
  const shift = await abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: 5000, evidenceId: await foto(u.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
  const base = { userId: u.id, shiftId: shift.id, motoboyId: ze.id, neighborhoodId: farol.id };
  // 2 entregas iFood (R$ 8 cada) + 1 manual normal (R$ 8) + 1 manual já contada no site (não soma)
  await registrarPedido(prisma, { ...base, source: "IFOOD", evidenceId: await foto(u.id, "COMANDA"), orderNumber: "A1", ifoodFeeCents: 1000 });
  await registrarPedido(prisma, { ...base, source: "IFOOD", evidenceId: await foto(u.id, "COMANDA"), orderNumber: "A2", ifoodFeeCents: 1000 });
  await registrarPedido(prisma, { ...base, source: "MANUAL", evidenceId: await foto(u.id, "COMANDA"), manualReason: "Cliente no balcão", typedFeeCents: 800 });
  await registrarPedido(prisma, { ...base, source: "MANUAL", evidenceId: await foto(u.id, "COMANDA"), manualReason: "Pedido do site", typedFeeCents: 800, alreadyInOwnSite: true });
  return { u, ze, shift };
}

describe("fechamento individual do motoboy", () => {
  beforeEach(resetDb);

  it("soma iFood + manuais + relatório do site, sem contar duas vezes a entrega já no site", async () => {
    const { u, ze, shift } = await cenario();
    const f = await fecharMotoboy(prisma, {
      userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 3, siteFeesCents: 2400,
      siteReportEvidenceId: await foto(u.id, "RELATORIO_SITE"), reportedCents: 2400 + 1600 + 800 + 2000,
    });
    expect(f).toMatchObject({ ifoodCount: 2, ifoodFeesCents: 1600, manualCount: 1, manualFeesCents: 800, siteFeesCents: 2400, calculatedCents: 6800, fuelAidCents: 2000, divergenceCents: 0 });
  });

  it("divergência exige justificativa e fica guardada (positiva e negativa)", async () => {
    const { u, ze, shift } = await cenario();
    const args = { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true };
    await expect(fecharMotoboy(prisma, { ...args, reportedCents: 5000 })).rejects.toMatchObject({ codigo: "DIVERGENCIA_SEM_JUSTIFICATIVA" });
    const f = await fecharMotoboy(prisma, { ...args, reportedCents: 5000, divergenceReason: "Disse que fez mais uma entrega" });
    expect(f.calculatedCents).toBe(4400);
    expect(f.divergenceCents).toBe(600);
    expect(f.divergenceReason).toContain("mais uma");
  });

  it("entregas do site exigem a foto do relatório; valor sem quantidade não passa", async () => {
    const { u, ze, shift } = await cenario();
    const args = { userId: u.id, shiftId: shift.id, motoboyId: ze.id, reportedCents: 4400 };
    await expect(fecharMotoboy(prisma, { ...args, siteCount: 2, siteFeesCents: 1600 })).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    await expect(fecharMotoboy(prisma, { ...args, siteCount: 0, siteFeesCents: 1600, semEntregasSite: true })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    // a pergunta do site próprio é obrigatória: sem entregas, precisa marcar que não houve
    await expect(fecharMotoboy(prisma, { ...args, siteCount: 0, siteFeesCents: 0 })).rejects.toMatchObject({ codigo: "SITE_PROPRIO_OBRIGATORIO" });
    await expect(fecharMotoboy(prisma, { ...args, siteCount: 2, siteFeesCents: 1600, siteReportEvidenceId: await foto(u.id, "COMANDA") })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
  });

  it("não fecha duas vezes o mesmo motoboy; anular libera refazer e estorna o dinheiro entregue", async () => {
    const { u, ze, shift } = await cenario();
    const args = { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4400 };
    const f = await fecharMotoboy(prisma, { ...args, cashHandedCents: 3000, cashEvidenceId: await foto(u.id, "CAIXA_MOVIMENTO") });
    await expect(fecharMotoboy(prisma, args)).rejects.toMatchObject({ codigo: "FECHAMENTO_JA_FEITO" });
    expect((await saldoDoCaixa(prisma, shift.id)).esperadoCents).toBe(8000); // 5000 + 3000 entregues pelo motoboy
    const mov = await prisma.cashMovement.findUniqueOrThrow({ where: { id: f.cashMovementId! } });
    expect(mov).toMatchObject({ kind: "ENTRADA", category: "DINHEIRO_MOTOBOY", amountCents: 3000, motoboyId: ze.id });

    await expect(anularFechamento(prisma, { userId: u.id, closingId: f.id, reason: "x" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await anularFechamento(prisma, { userId: u.id, closingId: f.id, reason: "Contei errado, refazer" });
    expect((await saldoDoCaixa(prisma, shift.id)).esperadoCents).toBe(5000);
    expect(await prisma.motoboyClosing.count({ where: { shiftId: shift.id } })).toBe(1); // continua guardado
    await fecharMotoboy(prisma, args); // agora pode refazer
  });

  it("dinheiro entregue exige a foto do dinheiro", async () => {
    const { u, ze, shift } = await cenario();
    await expect(
      fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4400, cashHandedCents: 1000 })
    ).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    expect(await prisma.motoboyClosing.count()).toBe(0); // nada ficou pela metade
  });

  it("fechamento geral mostra quem falta e o fechamento entra nas Análises", async () => {
    const { u, ze, shift } = await cenario();
    expect((await resumoGeral(prisma, shift.id)).faltamFechar).toEqual(["Zé"]);
    await fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 1, siteFeesCents: 800, siteReportEvidenceId: await foto(u.id, "RELATORIO_SITE"), reportedCents: 5200 });
    const g = await resumoGeral(prisma, shift.id);
    expect(g.faltamFechar).toEqual([]);
    expect(g.totais.calculadoCents).toBe(5200);
    const a = await analisarPeriodo(prisma, HOJE, HOJE);
    expect(a.motoboys[0]).toMatchObject({ sitePropriaCents: 800, sitePropriaQtd: 1, totalCents: 5200 });
  });

  it("saídas que não são troco aparecem como excepcionais no fechamento geral", async () => {
    const { u, shift } = await cenario();
    const mov = async (category: string, reason: string) => registrarMovimento(prisma, { userId: u.id, shiftId: shift.id, kind: "SAIDA", category, amountCents: 1000, party: "Fulano", reason, evidenceId: await foto(u.id, "CAIXA_MOVIMENTO") });
    await mov("TROCO_ENTREGA", "Troco do pedido 1");
    await mov("COMPRA_MATERIAL", "Compra de fita adesiva na papelaria");
    expect((await resumoGeral(prisma, shift.id)).saidasExcepcionais).toEqual({ qtd: 1, totalCents: 1000 });
  });
});

describe("extrato da maquininha no fechamento", () => {
  beforeEach(resetDb);

  it("total no cartão exige a foto do extrato, fica guardado e aparece nas Análises (sem entrar no pagamento)", async () => {
    const { u, ze, shift } = await cenario();
    const args = { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4400, cardTotalCents: 15000 };
    await expect(fecharMotoboy(prisma, args)).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    await expect(fecharMotoboy(prisma, { ...args, cardReportEvidenceId: await foto(u.id, "COMANDA") })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    const f = await fecharMotoboy(prisma, { ...args, cardReportEvidenceId: await foto(u.id, "EXTRATO_MAQUININHA") });
    expect(f.cardTotalCents).toBe(15000);
    expect(f.calculatedCents).toBe(4400); // cartão não muda o que o motoboy ganha
    const a = await analisarPeriodo(prisma, HOJE, HOJE);
    expect(a.motoboys[0]).toMatchObject({ cartaoCents: 15000, totalCents: 4400 });
    expect(a.totais.cartaoCents).toBe(15000);
  });

  it("sem cartão passado, nada é exigido", async () => {
    const { u, ze, shift } = await cenario();
    const f = await fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4400 });
    expect(f.cardTotalCents).toBe(0);
    expect(f.cardReportEvidenceId).toBeNull();
  });
});

describe("caixa: saída é troco; o resto é exceção", () => {
  beforeEach(resetDb);

  it("troco aceita motivo curto; outra saída exige motivo detalhado; pagamento de motoboy não é lançado à mão", async () => {
    const { u, shift } = await cenario();
    const mov = async (category: string, reason: string) => registrarMovimento(prisma, { userId: u.id, shiftId: shift.id, kind: "SAIDA", category, amountCents: 500, party: "Zé", reason, evidenceId: await foto(u.id, "CAIXA_MOVIMENTO") });
    await mov("TROCO_ENTREGA", "Troco R$ 50");
    await expect(mov("COMPRA_MATERIAL", "Sacola")).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await mov("COMPRA_MATERIAL", "Sacolas de papel pra entrega");
    await expect(mov("PAGAMENTO_MOTOBOY", "Pagamento da semana do Zé")).rejects.toMatchObject({ codigo: "CATEGORIA_AUTOMATICA" });
    await expect(mov("ADIANTAMENTO", "Adiantamento do Zé hoje")).rejects.toMatchObject({ codigo: "CATEGORIA_AUTOMATICA" });
  });
});

describe("encerrar o dia", () => {
  beforeEach(resetDb);

  const fecharOCaixa = async (u: string, shiftId: string) => {
    const { esperadoCents } = await saldoDoCaixa(prisma, shiftId);
    return fecharCaixa(prisma, { userId: u, shiftId, countedCents: esperadoCents, evidenceId: await foto(u, "CAIXA_FECHAMENTO" as any) });
  };

  it("exige o caixa fechado; com tudo certo o dia vira FECHADO e não aceita mais lançamentos", async () => {
    const { u, ze, shift } = await cenario();
    await expect(encerrarExpediente(prisma, { userId: u.id, shiftId: shift.id })).rejects.toMatchObject({ codigo: "CAIXA_NAO_FECHADO" });
    await fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4400 });
    await fecharOCaixa(u.id, shift.id);
    const up = await encerrarExpediente(prisma, { userId: u.id, shiftId: shift.id });
    expect(up).toMatchObject({ status: "FECHADO", closedById: u.id, closingPendencies: [] });
    expect(up.closedAt).toBeTruthy();
    await expect(encerrarExpediente(prisma, { userId: u.id, shiftId: shift.id })).rejects.toMatchObject({ codigo: "EXPEDIENTE_FECHADO" });
    await expect(registrarMovimento(prisma, { userId: u.id, shiftId: shift.id, kind: "ENTRADA", category: "SUPRIMENTO", amountCents: 100, party: "x", reason: "motivo teste", evidenceId: await foto(u.id, "CAIXA_MOVIMENTO") }))
      .rejects.toMatchObject({ codigo: "EXPEDIENTE_FECHADO" });
  });

  it("motoboy que trabalhou e não foi fechado trava; encerra só com confirmação + motivo e o dia fica PENDENTE", async () => {
    const { u, shift } = await cenario();
    await fecharOCaixa(u.id, shift.id);
    await expect(encerrarExpediente(prisma, { userId: u.id, shiftId: shift.id })).rejects.toMatchObject({ codigo: "PENDENCIAS_NO_ENCERRAMENTO" });
    await expect(encerrarExpediente(prisma, { userId: u.id, shiftId: shift.id, confirmarPendencias: true, note: "x" })).rejects.toMatchObject({ codigo: "PENDENCIAS_NO_ENCERRAMENTO" });
    const up = await encerrarExpediente(prisma, { userId: u.id, shiftId: shift.id, confirmarPendencias: true, note: "Motoboy foi embora sem fechar" });
    expect(up.status).toBe("PENDENTE");
    expect(up.closingPendencies[0]).toContain("Zé ainda não foi fechado");
    expect(up.closingNote).toContain("foi embora");
  });

  it("motoboy sem nenhuma entrega não trava o encerramento", async () => {
    const u = await criarDiretor();
    const ze = await criarMotoboy(prisma, u.id, { fullName: "Zé", modality: "FIXO" });
    const shift = await abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: 5000, evidenceId: await foto(u.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
    await fecharOCaixa(u.id, shift.id);
    expect((await encerrarExpediente(prisma, { userId: u.id, shiftId: shift.id })).status).toBe("FECHADO");
  });

  it("Administração reabre (com motivo): o dia e o caixa voltam a aceitar lançamentos; o histórico fica", async () => {
    const { u, ze, shift } = await cenario();
    await fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4400 });
    await fecharOCaixa(u.id, shift.id);
    await encerrarExpediente(prisma, { userId: u.id, shiftId: shift.id });
    await expect(reabrirExpediente(prisma, { userId: u.id, shiftId: shift.id, reason: "x" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    const r = await reabrirExpediente(prisma, { userId: u.id, shiftId: shift.id, reason: "Esqueci uma saída de troco" });
    expect(r.status).toBe("ABERTO");
    await registrarMovimento(prisma, { userId: u.id, shiftId: shift.id, kind: "SAIDA", category: "TROCO_ENTREGA", amountCents: 500, party: "Zé", reason: "Troco R$ 50", evidenceId: await foto(u.id, "CAIXA_MOVIMENTO") });
    expect(await prisma.cashClosing.count({ where: { shiftId: shift.id } })).toBe(1); // fechamento antigo guardado
    const dias = await listarDias(prisma);
    expect(dias[0]).toMatchObject({ status: "ABERTO" });
  });

  it("maquininha que não voltou aparece como pendência até ser devolvida", async () => {
    const { u, ze, shift } = await cenario();
    await fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4400 });
    await fecharOCaixa(u.id, shift.id);
    const m = await criarMaquininha(prisma, u.id, { label: "Stone 1" });
    await entregarMaquininha(prisma, { userId: u.id, machineId: m.id, motoboyId: ze.id, shiftId: shift.id });
    await expect(encerrarExpediente(prisma, { userId: u.id, shiftId: shift.id })).rejects.toMatchObject({ codigo: "PENDENCIAS_NO_ENCERRAMENTO" });
    await devolverMaquininha(prisma, { userId: u.id, machineId: m.id });
    expect((await encerrarExpediente(prisma, { userId: u.id, shiftId: shift.id })).status).toBe("FECHADO");
  });

  it("o dia seguinte abre normalmente depois de encerrar", async () => {
    const { u, ze, shift } = await cenario();
    await fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4400 });
    const c = await fecharOCaixa(u.id, shift.id);
    await encerrarExpediente(prisma, { userId: u.id, shiftId: shift.id });
    const amanha = await abrirExpediente(prisma, { userId: u.id, businessDate: new Date(Date.UTC(2026, 11, 2)), openingCashCents: c.countedCents, evidenceId: await foto(u.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
    expect(amanha.status).toBe("ABERTO");
    expect(amanha.expectedOpeningCents).toBe(c.countedCents);
  });
});

describe("relatório do motoboy", () => {
  beforeEach(resetDb);

  it("lista as entregas por rota, soma igual ao fechamento e inclui site próprio e cartão", async () => {
    const { u, ze, shift } = await cenario();
    const rota = await criarRota(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id });
    await prisma.deliveryOrder.updateMany({ where: { shiftId: shift.id, source: "IFOOD" }, data: { routeId: rota.id } });
    await fecharMotoboy(prisma, {
      userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 3, siteFeesCents: 2400, siteReportEvidenceId: await foto(u.id, "RELATORIO_SITE"),
      cardTotalCents: 9000, cardReportEvidenceId: await foto(u.id, "EXTRATO_MAQUININHA"), reportedCents: 6800,
    });
    const r = await relatorioMotoboy(prisma, { motoboyId: ze.id, de: HOJE, ate: HOJE, comPagamentos: false });
    expect(r.dias).toHaveLength(1);
    expect(r.dias[0].rotas[0].pedidos).toHaveLength(2);
    expect(r.dias[0].soltos).toHaveLength(2); // manuais (uma já no site próprio)
    expect(r.totais).toMatchObject({ entregas: 3, ifoodCents: 1600, manualCents: 800, siteQtd: 3, siteCents: 2400, cartaoCents: 9000, totalCents: 6800 });
    expect(r.dias[0].totalDiaCents).toBe(6800);
    expect(r.pagamentos).toBeNull(); // quem só registra não vê pagamentos
    const adm = await relatorioMotoboy(prisma, { motoboyId: ze.id, de: HOJE, ate: HOJE, comPagamentos: true });
    expect(adm.pagamentos).toEqual([]);
  });

  it("dia sem movimento não aparece; período sem nada volta vazio", async () => {
    const { ze } = await cenario();
    const r = await relatorioMotoboy(prisma, { motoboyId: ze.id, de: new Date(Date.UTC(2026, 10, 1)), ate: new Date(Date.UTC(2026, 10, 5)), comPagamentos: true });
    expect(r.dias).toEqual([]);
    expect(r.totais.totalCents).toBe(0);
  });
});

describe("apagar dia de teste (só Administração)", () => {
  beforeEach(resetDb);

  it("apaga o dia e tudo dele (inclusive fotos), registra no histórico e libera abrir o dia de novo", async () => {
    const { u, ze, shift } = await cenario();
    await fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 1, siteFeesCents: 800, siteReportEvidenceId: await foto(u.id, "RELATORIO_SITE"), reportedCents: 5200 });
    await registrarMovimento(prisma, { userId: u.id, shiftId: shift.id, kind: "SAIDA", category: "TROCO_ENTREGA", amountCents: 500, party: "Zé", reason: "Troco R$ 50", evidenceId: await foto(u.id, "CAIXA_MOVIMENTO") });
    await expect(apagarExpedienteDeTeste(prisma, { userId: u.id, shiftId: shift.id, confirmacao: "sim" })).rejects.toMatchObject({ codigo: "CONFIRMACAO_OBRIGATORIA" });
    const c = await apagarExpedienteDeTeste(prisma, { userId: u.id, shiftId: shift.id, confirmacao: "apagar" });
    expect(c).toMatchObject({ entregas: 4, movimentosCaixa: 1, fechamentosMotoboy: 1 });
    expect(await prisma.deliveryShift.count()).toBe(0);
    expect(await prisma.deliveryOrder.count()).toBe(0);
    expect(await prisma.evidence.count()).toBe(0);
    expect(await prisma.motoboy.count()).toBe(1); // cadastros ficam
    expect((await prisma.auditLog.findMany({ where: { action: "SHIFT_DELETED_TEST" } })).length).toBe(1);
    await abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: 5000, evidenceId: await foto(u.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
  });
});
