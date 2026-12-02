import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarMotoboy } from "../lib/delivery-cadastros";
import { estornarMovimento, fecharCaixa, reabrirCaixa, registrarMovimento, saldoDoCaixa } from "../lib/delivery-caixa";
import { criarMaquininha, devolverMaquininha, editarMaquininha, entregarMaquininha, transferirMaquininha } from "../lib/delivery-maquininhas";
import { mensagemDivergencia } from "../lib/delivery-labels";
import { formatBRL } from "../lib/money";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const DIA1 = new Date(Date.UTC(2026, 11, 1));
const DIA2 = new Date(Date.UTC(2026, 11, 2));
type Kind = "CAIXA_ABERTURA" | "CAIXA_MOVIMENTO" | "CAIXA_FECHAMENTO";
const foto = async (u: string, kind: Kind) => (await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: u })).id;

async function abrir(u: string, cents = 10000, date = DIA1, extra: Record<string, unknown> = {}, motoboyIds: string[] = []) {
  return abrirExpediente(prisma, { userId: u, businessDate: date, openingCashCents: cents, evidenceId: await foto(u, "CAIXA_ABERTURA"), motoboyIds, ...extra });
}
async function mov(u: string, shiftId: string, kind: "ENTRADA" | "SAIDA", category: string, amountCents: number, over: Record<string, unknown> = {}) {
  return registrarMovimento(prisma, { userId: u, shiftId, kind, category, amountCents, party: "Fulano", reason: "Motivo detalhado", evidenceId: await foto(u, "CAIXA_MOVIMENTO"), ...over });
}

describe("caixa — saldo e fechamento", () => {
  beforeEach(resetDb);

  it("Teste 9 do documento: 100 + 850 − 150 = 800; contado 780 → divergência −20", async () => {
    const u = await criarDiretor();
    const s = await abrir(u.id, 10000);
    await mov(u.id, s.id, "ENTRADA", "PEDIDO_DINHEIRO", 85000);
    await mov(u.id, s.id, "SAIDA", "COMPRA_MATERIAL", 15000);
    expect((await saldoDoCaixa(prisma, s.id)).esperadoCents).toBe(80000);

    await expect(
      fecharCaixa(prisma, { userId: u.id, shiftId: s.id, countedCents: 78000, evidenceId: await foto(u.id, "CAIXA_FECHAMENTO") })
    ).rejects.toMatchObject({ codigo: "JUSTIFICATIVA_OBRIGATORIA" });

    const c = await fecharCaixa(prisma, { userId: u.id, shiftId: s.id, countedCents: 78000, divergenceReason: "Troco dado errado", evidenceId: await foto(u.id, "CAIXA_FECHAMENTO") });
    expect(c.expectedCents).toBe(80000);
    expect(c.divergenceCents).toBe(-2000);
    expect(c.divergenceReason).toBe("Troco dado errado"); // a justificativa não apaga a divergência
    expect(mensagemDivergencia(c.divergenceCents, formatBRL)!.replace(/\s/g, " ")).toBe("Divergência negativa de R$ 20,00. Informe o motivo.");
  });

  it("sobra também exige justificativa; sem divergência não exige", async () => {
    const u = await criarDiretor();
    const s = await abrir(u.id, 10000);
    await expect(
      fecharCaixa(prisma, { userId: u.id, shiftId: s.id, countedCents: 10500, evidenceId: await foto(u.id, "CAIXA_FECHAMENTO") })
    ).rejects.toMatchObject({ codigo: "JUSTIFICATIVA_OBRIGATORIA" });
    const ok = await fecharCaixa(prisma, { userId: u.id, shiftId: s.id, countedCents: 10000, evidenceId: await foto(u.id, "CAIXA_FECHAMENTO") });
    expect(ok.divergenceCents).toBe(0);
  });

  it("fechar sem foto é recusado", async () => {
    const u = await criarDiretor();
    const s = await abrir(u.id);
    await expect(fecharCaixa(prisma, { userId: u.id, shiftId: s.id, countedCents: 10000 })).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
  });

  it("depois de fechado não aceita movimento nem estorno; só reabrindo (histórico preservado)", async () => {
    const u = await criarDiretor();
    const s = await abrir(u.id);
    const m = await mov(u.id, s.id, "ENTRADA", "SUPRIMENTO", 5000);
    await fecharCaixa(prisma, { userId: u.id, shiftId: s.id, countedCents: 15000, evidenceId: await foto(u.id, "CAIXA_FECHAMENTO") });

    await expect(mov(u.id, s.id, "ENTRADA", "TROCO", 100)).rejects.toMatchObject({ codigo: "CAIXA_FECHADO" });
    await expect(estornarMovimento(prisma, { userId: u.id, movementId: m.id, reason: "lançado errado" })).rejects.toMatchObject({ codigo: "CAIXA_FECHADO" });
    await expect(fecharCaixa(prisma, { userId: u.id, shiftId: s.id, countedCents: 1, evidenceId: await foto(u.id, "CAIXA_FECHAMENTO"), divergenceReason: "teste teste" })).rejects.toMatchObject({ codigo: "CAIXA_FECHADO" });

    await reabrirCaixa(prisma, { userId: u.id, shiftId: s.id, reason: "Esqueci uma saída" });
    expect(await prisma.cashClosing.count({ where: { shiftId: s.id } })).toBe(1); // antigo continua guardado
    await mov(u.id, s.id, "SAIDA", "COMPRA_MATERIAL", 1000);
    const novo = await fecharCaixa(prisma, { userId: u.id, shiftId: s.id, countedCents: 14000, evidenceId: await foto(u.id, "CAIXA_FECHAMENTO") });
    expect(novo.divergenceCents).toBe(0);
    expect(await prisma.cashClosing.count({ where: { shiftId: s.id } })).toBe(2);
  });

  it("abertura do dia seguinte precisa de justificativa se difere do que foi contado no fechamento", async () => {
    const u = await criarDiretor();
    const s = await abrir(u.id, 10000, DIA1);
    await fecharCaixa(prisma, { userId: u.id, shiftId: s.id, countedCents: 10000, evidenceId: await foto(u.id, "CAIXA_FECHAMENTO") });

    await expect(abrir(u.id, 9000, DIA2)).rejects.toMatchObject({ codigo: "JUSTIFICATIVA_OBRIGATORIA" });
    const igual = await abrir(u.id, 10000, DIA2);
    expect(igual.expectedOpeningCents).toBe(10000);
    expect(igual.openingDivergenceNote).toBeNull();
  });

  it("abertura com valor diferente guarda esperado e justificativa", async () => {
    const u = await criarDiretor();
    const s = await abrir(u.id, 10000, DIA1);
    await fecharCaixa(prisma, { userId: u.id, shiftId: s.id, countedCents: 10000, evidenceId: await foto(u.id, "CAIXA_FECHAMENTO") });
    const d2 = await abrir(u.id, 9000, DIA2, { divergenceNote: "Troco levado pelo dono" });
    expect(d2.expectedOpeningCents).toBe(10000);
    expect(d2.openingDivergenceNote).toBe("Troco levado pelo dono");
  });
});

describe("caixa — movimentos", () => {
  beforeEach(resetDb);

  it("saída exige quem recebeu, motivo, valor > 0 e comprovante", async () => {
    const u = await criarDiretor();
    const s = await abrir(u.id);
    await expect(mov(u.id, s.id, "SAIDA", "SANGRIA", 1000, { party: "  " })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(mov(u.id, s.id, "SAIDA", "SANGRIA", 1000, { reason: "ok" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(mov(u.id, s.id, "SAIDA", "SANGRIA", 0)).rejects.toMatchObject({ codigo: "VALOR_INVALIDO" });
    await expect(mov(u.id, s.id, "SAIDA", "SANGRIA", 1000, { evidenceId: null })).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    expect(await prisma.cashMovement.count()).toBe(0);
  });

  it("categoria de entrada não vale pra saída e vice-versa; dinheiro de motoboy exige o motoboy", async () => {
    const u = await criarDiretor();
    const s = await abrir(u.id);
    await expect(mov(u.id, s.id, "SAIDA", "SUPRIMENTO", 1000)).rejects.toMatchObject({ codigo: "CATEGORIA_INVALIDA" });
    await expect(mov(u.id, s.id, "ENTRADA", "SANGRIA", 1000)).rejects.toMatchObject({ codigo: "CATEGORIA_INVALIDA" });
    await expect(mov(u.id, s.id, "ENTRADA", "DINHEIRO_MOTOBOY", 1000)).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    const m = await criarMotoboy(prisma, u.id, { fullName: "Zé", modality: "FIXO" });
    await mov(u.id, s.id, "ENTRADA", "DINHEIRO_MOTOBOY", 1000, { motoboyId: m.id });
  });

  it("comprovante: precisa ser do mesmo usuário, do tipo certo e não pode ser reaproveitado", async () => {
    const a = await criarDiretor();
    const b = await criarDiretor();
    const s = await abrir(a.id);
    const fotoDeA = await foto(a.id, "CAIXA_MOVIMENTO");
    await expect(mov(b.id, s.id, "ENTRADA", "TROCO", 100, { evidenceId: fotoDeA })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    await expect(mov(a.id, s.id, "ENTRADA", "TROCO", 100, { evidenceId: await foto(a.id, "CAIXA_FECHAMENTO") })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    await mov(a.id, s.id, "ENTRADA", "TROCO", 100, { evidenceId: fotoDeA });
    await expect(mov(a.id, s.id, "ENTRADA", "TROCO", 100, { evidenceId: fotoDeA })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
  });

  it("estorno não apaga: o original fica guardado e sai do saldo", async () => {
    const u = await criarDiretor();
    const s = await abrir(u.id, 10000);
    const m = await mov(u.id, s.id, "SAIDA", "COMPRA_MATERIAL", 3000);
    expect((await saldoDoCaixa(prisma, s.id)).esperadoCents).toBe(7000);

    await expect(estornarMovimento(prisma, { userId: u.id, movementId: m.id, reason: "x" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await estornarMovimento(prisma, { userId: u.id, movementId: m.id, reason: "Valor digitado errado" });
    expect((await saldoDoCaixa(prisma, s.id)).esperadoCents).toBe(10000);
    const guardado = await prisma.cashMovement.findUnique({ where: { id: m.id } });
    expect(guardado).toMatchObject({ status: "ESTORNADO", amountCents: 3000, reversalReason: "Valor digitado errado" });
    await expect(estornarMovimento(prisma, { userId: u.id, movementId: m.id, reason: "de novo, de novo" })).rejects.toMatchObject({ codigo: "JA_ESTORNADO" });
  });
});

describe("maquininhas", () => {
  beforeEach(resetDb);

  async function cenario() {
    const u = await criarDiretor();
    const m1 = await criarMotoboy(prisma, u.id, { fullName: "Zé", modality: "FIXO" });
    const m2 = await criarMotoboy(prisma, u.id, { fullName: "Beto", modality: "FIXO" });
    const s = await abrir(u.id, 10000, DIA1, {}, [m1.id, m2.id]);
    const maq = await criarMaquininha(prisma, u.id, { label: "Maq 1", operator: "Stone" });
    return { u, m1, m2, s, maq };
  }

  it("uma maquininha não pode estar com dois motoboys ao mesmo tempo", async () => {
    const { u, m1, m2, s, maq } = await cenario();
    await entregarMaquininha(prisma, { userId: u.id, machineId: maq.id, motoboyId: m1.id, shiftId: s.id });
    await expect(entregarMaquininha(prisma, { userId: u.id, machineId: maq.id, motoboyId: m2.id, shiftId: s.id })).rejects.toMatchObject({ codigo: "MAQUININHA_EM_USO" });
  });

  it("a trava do banco segura até duas entregas simultâneas", async () => {
    const { u, m1, m2, s, maq } = await cenario();
    const r = await Promise.allSettled([
      entregarMaquininha(prisma, { userId: u.id, machineId: maq.id, motoboyId: m1.id, shiftId: s.id }),
      entregarMaquininha(prisma, { userId: u.id, machineId: maq.id, motoboyId: m2.id, shiftId: s.id }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.cardMachineAssignment.count({ where: { machineId: maq.id, returnedAt: null } })).toBe(1);
  });

  it("transferência devolve ao anterior e entrega ao novo, guardando o histórico", async () => {
    const { u, m1, m2, s, maq } = await cenario();
    await entregarMaquininha(prisma, { userId: u.id, machineId: maq.id, motoboyId: m1.id, shiftId: s.id });
    await transferirMaquininha(prisma, { userId: u.id, machineId: maq.id, motoboyId: m2.id, shiftId: s.id });
    const todas = await prisma.cardMachineAssignment.findMany({ where: { machineId: maq.id }, orderBy: { handedOutAt: "asc" } });
    expect(todas).toHaveLength(2);
    expect(todas[0].returnedAt).not.toBeNull();
    expect(todas[1]).toMatchObject({ motoboyId: m2.id, returnedAt: null });
    await expect(transferirMaquininha(prisma, { userId: u.id, machineId: maq.id, motoboyId: m2.id, shiftId: s.id })).rejects.toMatchObject({ codigo: "MESMO_MOTOBOY" });
  });

  it("só entrega a motoboy que está no expediente; devolver libera; inativar exige devolução", async () => {
    const { u, m1, s, maq } = await cenario();
    const fora = await criarMotoboy(prisma, u.id, { fullName: "Fora", modality: "EXTRA" });
    await expect(entregarMaquininha(prisma, { userId: u.id, machineId: maq.id, motoboyId: fora.id, shiftId: s.id })).rejects.toMatchObject({ codigo: "MOTOBOY_FORA_DO_EXPEDIENTE" });

    await entregarMaquininha(prisma, { userId: u.id, machineId: maq.id, motoboyId: m1.id, shiftId: s.id });
    await expect(editarMaquininha(prisma, u.id, maq.id, { active: false })).rejects.toMatchObject({ codigo: "MAQUININHA_EM_USO" });
    await devolverMaquininha(prisma, { userId: u.id, machineId: maq.id });
    await expect(devolverMaquininha(prisma, { userId: u.id, machineId: maq.id })).rejects.toMatchObject({ codigo: "MAQUININHA_LIVRE" });
    await editarMaquininha(prisma, u.id, maq.id, { active: false });
  });
});
