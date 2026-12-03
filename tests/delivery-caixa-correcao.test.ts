import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { alterarAberturaCaixa, alterarContagemFechamento, alterarValorMovimento, fecharCaixa, registrarMovimento, saldoDoCaixa } from "../lib/delivery-caixa";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const DIA = new Date(Date.UTC(2026, 11, 1));
type Kind = "CAIXA_ABERTURA" | "CAIXA_MOVIMENTO" | "CAIXA_FECHAMENTO";
const foto = async (u: string, kind: Kind) => (await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: u })).id;

async function cenario() {
  const adm = await criarDiretor();
  const atendente = await criarDiretor();
  const shift = await abrirExpediente(prisma, { userId: atendente.id, businessDate: DIA, openingCashCents: 10000, evidenceId: await foto(atendente.id, "CAIXA_ABERTURA"), motoboyIds: [] });
  const saida = await registrarMovimento(prisma, { userId: atendente.id, shiftId: shift.id, kind: "SAIDA", category: "COMPRA_MATERIAL", amountCents: 1500, party: "Mercado", reason: "Compra de material", evidenceId: await foto(atendente.id, "CAIXA_MOVIMENTO") });
  return { adm, atendente, shift, saida };
}

describe("caixa — a Administração corrige valor colocado errado (o original fica guardado)", () => {
  beforeEach(resetDb);

  it("valor de um lançamento: muda o saldo, guarda o original, exige motivo", async () => {
    const c = await cenario();
    await expect(alterarValorMovimento(prisma, { userId: c.adm.id, movementId: c.saida.id, valueCents: 150, reason: "x" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(alterarValorMovimento(prisma, { userId: c.adm.id, movementId: c.saida.id, valueCents: 1500, reason: "mesmo valor" })).rejects.toMatchObject({ codigo: "SEM_MUDANCA" });
    expect((await saldoDoCaixa(prisma, c.shift.id)).esperadoCents).toBe(8500);
    const m = await alterarValorMovimento(prisma, { userId: c.adm.id, movementId: c.saida.id, valueCents: 150, reason: "Digitaram 15,00 em vez de 1,50" });
    expect(m).toMatchObject({ amountCents: 150, originalAmountCents: 1500, amountChangedById: c.adm.id });
    expect((await saldoDoCaixa(prisma, c.shift.id)).esperadoCents).toBe(9850);
    // corrigir de novo mantém o PRIMEIRO valor como original
    const m2 = await alterarValorMovimento(prisma, { userId: c.adm.id, movementId: c.saida.id, valueCents: 200, reason: "Era 2,00 mesmo" });
    expect(m2).toMatchObject({ amountCents: 200, originalAmountCents: 1500 });
  });

  it("lançamento estornado ou automático do motoboy não se corrige aqui", async () => {
    const c = await cenario();
    await prisma.cashMovement.update({ where: { id: c.saida.id }, data: { status: "ESTORNADO" } });
    await expect(alterarValorMovimento(prisma, { userId: c.adm.id, movementId: c.saida.id, valueCents: 100, reason: "Corrigindo valor" })).rejects.toMatchObject({ codigo: "JA_ESTORNADO" });
    await prisma.cashMovement.update({ where: { id: c.saida.id }, data: { status: "ATIVO", category: "PAGAMENTO_MOTOBOY" } });
    await expect(alterarValorMovimento(prisma, { userId: c.adm.id, movementId: c.saida.id, valueCents: 100, reason: "Corrigindo valor" })).rejects.toMatchObject({ codigo: "LANCAMENTO_AUTOMATICO" });
  });

  it("abertura: muda o esperado e guarda o original", async () => {
    const c = await cenario();
    await alterarAberturaCaixa(prisma, { userId: c.adm.id, shiftId: c.shift.id, valueCents: 20000, reason: "Troco inicial era R$ 200" });
    const s = await prisma.deliveryShift.findUniqueOrThrow({ where: { id: c.shift.id } });
    expect(s).toMatchObject({ openingCashCents: 20000, originalOpeningCashCents: 10000, openingChangedById: c.adm.id });
    expect((await saldoDoCaixa(prisma, c.shift.id)).esperadoCents).toBe(18500);
  });

  it("caixa já fechado: corrigir o lançamento ou a abertura refaz o esperado e a divergência; dá pra corrigir o contado", async () => {
    const c = await cenario();
    await fecharCaixa(prisma, { userId: c.atendente.id, shiftId: c.shift.id, countedCents: 9850, divergenceReason: "Valor de saída digitado errado", evidenceId: await foto(c.atendente.id, "CAIXA_FECHAMENTO") });
    let f = await prisma.cashClosing.findFirstOrThrow({ where: { shiftId: c.shift.id } });
    expect(f).toMatchObject({ expectedCents: 8500, divergenceCents: 1350 });
    await alterarValorMovimento(prisma, { userId: c.adm.id, movementId: c.saida.id, valueCents: 150, reason: "Digitaram 15,00 em vez de 1,50" });
    f = await prisma.cashClosing.findFirstOrThrow({ where: { shiftId: c.shift.id } });
    expect(f).toMatchObject({ expectedCents: 9850, divergenceCents: 0, countedCents: 9850 });
    await alterarContagemFechamento(prisma, { userId: c.adm.id, shiftId: c.shift.id, valueCents: 9800, reason: "Contaram uma nota de 50 a menos" });
    f = await prisma.cashClosing.findFirstOrThrow({ where: { shiftId: c.shift.id } });
    expect(f).toMatchObject({ countedCents: 9800, originalCountedCents: 9850, divergenceCents: -50 });
    expect(f.countedChangeReason).toContain("nota de 50");
  });
});
