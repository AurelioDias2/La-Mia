import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { registrarPedido } from "../lib/delivery-pedidos";
import { registrarMovimento, saldoDoCaixa } from "../lib/delivery-caixa";
import { anularFechamento, fecharMotoboy, resumoGeral } from "../lib/delivery-fechamento";
import { analisarPeriodo } from "../lib/delivery-analises";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const HOJE = new Date(Date.UTC(2026, 11, 1));
type K = "COMANDA" | "CAIXA_ABERTURA" | "CAIXA_MOVIMENTO" | "RELATORIO_SITE" | "EXTRATO_MAQUININHA";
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
      siteReportEvidenceId: await foto(u.id, "RELATORIO_SITE"), reportedCents: 2400 + 1600 + 800,
    });
    expect(f).toMatchObject({ ifoodCount: 2, ifoodFeesCents: 1600, manualCount: 1, manualFeesCents: 800, siteFeesCents: 2400, calculatedCents: 4800, divergenceCents: 0 });
  });

  it("divergência exige justificativa e fica guardada (positiva e negativa)", async () => {
    const { u, ze, shift } = await cenario();
    const args = { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0 };
    await expect(fecharMotoboy(prisma, { ...args, reportedCents: 3000 })).rejects.toMatchObject({ codigo: "DIVERGENCIA_SEM_JUSTIFICATIVA" });
    const f = await fecharMotoboy(prisma, { ...args, reportedCents: 3000, divergenceReason: "Disse que fez mais uma entrega" });
    expect(f.calculatedCents).toBe(2400);
    expect(f.divergenceCents).toBe(600);
    expect(f.divergenceReason).toContain("mais uma");
  });

  it("entregas do site exigem a foto do relatório; valor sem quantidade não passa", async () => {
    const { u, ze, shift } = await cenario();
    const args = { userId: u.id, shiftId: shift.id, motoboyId: ze.id, reportedCents: 2400 };
    await expect(fecharMotoboy(prisma, { ...args, siteCount: 2, siteFeesCents: 1600 })).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    await expect(fecharMotoboy(prisma, { ...args, siteCount: 0, siteFeesCents: 1600 })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(fecharMotoboy(prisma, { ...args, siteCount: 2, siteFeesCents: 1600, siteReportEvidenceId: await foto(u.id, "COMANDA") })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
  });

  it("não fecha duas vezes o mesmo motoboy; anular libera refazer e estorna o dinheiro entregue", async () => {
    const { u, ze, shift } = await cenario();
    const args = { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, reportedCents: 2400 };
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
      fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, reportedCents: 2400, cashHandedCents: 1000 })
    ).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    expect(await prisma.motoboyClosing.count()).toBe(0); // nada ficou pela metade
  });

  it("fechamento geral mostra quem falta e o fechamento entra nas Análises", async () => {
    const { u, ze, shift } = await cenario();
    expect((await resumoGeral(prisma, shift.id)).faltamFechar).toEqual(["Zé"]);
    await fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 1, siteFeesCents: 800, siteReportEvidenceId: await foto(u.id, "RELATORIO_SITE"), reportedCents: 3200 });
    const g = await resumoGeral(prisma, shift.id);
    expect(g.faltamFechar).toEqual([]);
    expect(g.totais.calculadoCents).toBe(3200);
    const a = await analisarPeriodo(prisma, HOJE, HOJE);
    expect(a.motoboys[0]).toMatchObject({ sitePropriaCents: 800, sitePropriaQtd: 1, totalCents: 3200 });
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
    const args = { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, reportedCents: 2400, cardTotalCents: 15000 };
    await expect(fecharMotoboy(prisma, args)).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    await expect(fecharMotoboy(prisma, { ...args, cardReportEvidenceId: await foto(u.id, "COMANDA") })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    const f = await fecharMotoboy(prisma, { ...args, cardReportEvidenceId: await foto(u.id, "EXTRATO_MAQUININHA") });
    expect(f.cardTotalCents).toBe(15000);
    expect(f.calculatedCents).toBe(2400); // cartão não muda o que o motoboy ganha
    const a = await analisarPeriodo(prisma, HOJE, HOJE);
    expect(a.motoboys[0]).toMatchObject({ cartaoCents: 15000, totalCents: 2400 });
    expect(a.totais.cartaoCents).toBe(15000);
  });

  it("sem cartão passado, nada é exigido", async () => {
    const { u, ze, shift } = await cenario();
    const f = await fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, reportedCents: 2400 });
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
