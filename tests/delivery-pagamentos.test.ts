import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { registrarPedido } from "../lib/delivery-pedidos";
import { saldoDoCaixa } from "../lib/delivery-caixa";
import { dataDoExpediente } from "../lib/delivery-date";
import { estornarPagamento, periodoDoCiclo, registrarPagamento, resumoPagamentos, saldoDoPeriodo } from "../lib/delivery-pagamentos";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
type K = "COMANDA" | "CAIXA_ABERTURA" | "PAGAMENTO_MOTOBOY";
const foto = async (u: string, kind: K) => (await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: u })).id;
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("ciclos de pagamento", () => {
  it("segunda a quinta, sexta a domingo e semana inteira", () => {
    const qua = d("2026-12-02"); // quarta-feira
    expect(periodoDoCiclo("SEG_QUI", qua)).toEqual({ de: d("2026-11-30"), ate: d("2026-12-03") });
    expect(periodoDoCiclo("SEX_DOM", qua)).toEqual({ de: d("2026-12-04"), ate: d("2026-12-06") });
    expect(periodoDoCiclo("SEMANA", qua)).toEqual({ de: d("2026-11-30"), ate: d("2026-12-06") });
    expect(periodoDoCiclo("SEMANA", d("2026-12-06"))).toEqual({ de: d("2026-11-30"), ate: d("2026-12-06") }); // domingo ainda é da mesma semana
  });
  it("personalizado exige datas coerentes", () => {
    expect(() => periodoDoCiclo("PERSONALIZADO", qua())).toThrow();
    expect(() => periodoDoCiclo("PERSONALIZADO", qua(), { de: d("2026-12-05"), ate: d("2026-12-01") })).toThrow();
    expect(periodoDoCiclo("PERSONALIZADO", qua(), { de: d("2026-12-01"), ate: d("2026-12-02") }).ate).toEqual(d("2026-12-02"));
  });
});
const qua = () => d("2026-12-02");

async function cenario(opts: { pix?: boolean } = {}) {
  const u = await criarDiretor();
  const ze = await criarMotoboy(prisma, u.id, {
    fullName: "Zé", modality: "FIXO", ...(opts.pix === false ? {} : { pixKeyType: "TELEFONE", pixKey: "98999990000", pixHolderName: "Zé" }),
  } as any);
  const farol = await criarBairro(prisma, u.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
  const hoje = dataDoExpediente();
  const shift = await abrirExpediente(prisma, { userId: u.id, businessDate: hoje, openingCashCents: 20000, evidenceId: await foto(u.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
  for (const n of ["1", "2", "3", "4", "5"]) {
    await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, neighborhoodId: farol.id, source: "IFOOD", evidenceId: await foto(u.id, "COMANDA"), orderNumber: n, ifoodFeeCents: 1000 });
  } // ganho = 5 × R$ 8 = R$ 40
  return { u, ze, shift, hoje };
}

const pagar = async (c: Awaited<ReturnType<typeof cenario>>, over: Record<string, unknown> = {}) =>
  registrarPagamento(prisma, {
    userId: c.u.id, motoboyId: c.ze.id, kind: "PAGAMENTO", cycle: "SEMANA", refDate: c.hoje, amountCents: 1000, method: "PIX",
    evidenceId: await foto(c.u.id, "PAGAMENTO_MOTOBOY"), ...over,
  } as any);

describe("pagamentos a motoboys", () => {
  beforeEach(resetDb);

  it("saldo do período: ganho − pago − adiantado; pagamento parcial até zerar", async () => {
    const c = await cenario();
    const { de, ate } = periodoDoCiclo("SEMANA", c.hoje);
    expect((await saldoDoPeriodo(prisma, c.ze.id, de, ate)).saldoCents).toBe(6000); // 5 entregas R$ 40 + ajuda de combustível R$ 20 (dia trabalhado, mesmo sem fechar)
    await pagar(c, { amountCents: 1500 });
    await pagar(c, { kind: "ADIANTAMENTO", amountCents: 500, note: "Pediu pro aluguel", confirmarDuplicado: true });
    expect(await saldoDoPeriodo(prisma, c.ze.id, de, ate)).toMatchObject({ ganhoCents: 6000, pagoCents: 1500, adiantadoCents: 500, saldoCents: 4000 });
    await expect(pagar(c, { amountCents: 4100 })).rejects.toMatchObject({ codigo: "PAGAMENTO_MAIOR_QUE_SALDO" });
    await pagar(c, { amountCents: 4000 });
    await expect(pagar(c, { amountCents: 100 })).rejects.toMatchObject({ codigo: "SEM_SALDO" });
    const r = await resumoPagamentos(prisma, de, ate);
    expect(r.motoboys[0]).toMatchObject({ situacao: "PAGO", saldoCents: 0 });
  });

  it("comprovante é obrigatório e cada comprovante vale um pagamento só", async () => {
    const c = await cenario();
    await expect(pagar(c, { evidenceId: null })).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    const ev = await foto(c.u.id, "PAGAMENTO_MOTOBOY");
    await pagar(c, { evidenceId: ev, amountCents: 500 });
    await expect(pagar(c, { evidenceId: ev, amountCents: 600 })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
  });

  it("mesmo pagamento repetido em poucos minutos é barrado, a menos que confirmado", async () => {
    const c = await cenario();
    await pagar(c, { amountCents: 1000 });
    await expect(pagar(c, { amountCents: 1000 })).rejects.toMatchObject({ codigo: "POSSIVEL_DUPLICIDADE" });
    await pagar(c, { amountCents: 1000, confirmarDuplicado: true });
  });

  it("período que cruza outro já pago é recusado; o mesmo período pode ter vários pagamentos parciais", async () => {
    const c = await cenario();
    await pagar(c, { cycle: "PERSONALIZADO", custom: { de: c.hoje, ate: c.hoje }, amountCents: 500 });
    await expect(pagar(c, { cycle: "SEMANA", amountCents: 600 })).rejects.toMatchObject({ codigo: "PERIODO_SOBREPOSTO" });
    await pagar(c, { cycle: "PERSONALIZADO", custom: { de: c.hoje, ate: c.hoje }, amountCents: 700 }); // mesmo período: ok
  });

  it("Pix só pra chave cadastrada e aprovada", async () => {
    const sem = await cenario({ pix: false });
    await expect(pagar(sem)).rejects.toMatchObject({ codigo: "PIX_NAO_CADASTRADO" });
    await resetDb();
    const c = await cenario();
    await prisma.motoboy.update({ where: { id: c.ze.id }, data: { pixPendingReview: true } });
    await expect(pagar(c)).rejects.toMatchObject({ codigo: "PIX_EM_CONFERENCIA" });
  });

  it("adiantamento exige justificativa", async () => {
    const c = await cenario();
    await expect(pagar(c, { kind: "ADIANTAMENTO", amountCents: 500 })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
  });

  it("pagamento em dinheiro lança a saída no caixa sozinho; estornar devolve o dinheiro ao caixa e mantém o registro", async () => {
    const c = await cenario();
    const antes = (await saldoDoCaixa(prisma, c.shift.id)).esperadoCents;
    const p = await pagar(c, { method: "DINHEIRO", amountCents: 1200 });
    expect(p.cashMovementId).toBeTruthy();
    expect((await saldoDoCaixa(prisma, c.shift.id)).esperadoCents).toBe(antes - 1200);
    const mov = await prisma.cashMovement.findUniqueOrThrow({ where: { id: p.cashMovementId! } });
    expect(mov).toMatchObject({ kind: "SAIDA", category: "PAGAMENTO_MOTOBOY", amountCents: 1200, motoboyId: c.ze.id });

    await expect(estornarPagamento(prisma, { userId: c.u.id, paymentId: p.id, reason: "x" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await estornarPagamento(prisma, { userId: c.u.id, paymentId: p.id, reason: "Pagou na pessoa errada" });
    expect((await saldoDoCaixa(prisma, c.shift.id)).esperadoCents).toBe(antes);
    const guardado = await prisma.motoboyPayment.findUniqueOrThrow({ where: { id: p.id } });
    expect(guardado.status).toBe("ESTORNADO");
    const { de, ate } = periodoDoCiclo("SEMANA", c.hoje);
    expect((await saldoDoPeriodo(prisma, c.ze.id, de, ate)).saldoCents).toBe(6000); // voltou a dever
    await expect(estornarPagamento(prisma, { userId: c.u.id, paymentId: p.id, reason: "de novo" })).rejects.toMatchObject({ codigo: "JA_ESTORNADO" });
  });

  it("pagamento em dinheiro sem expediente aberto não é feito", async () => {
    const c = await cenario();
    await prisma.deliveryShift.update({ where: { id: c.shift.id }, data: { status: "FECHADO" } });
    await expect(pagar(c, { method: "DINHEIRO" })).rejects.toMatchObject({ codigo: "EXPEDIENTE_FECHADO" });
    expect(await prisma.motoboyPayment.count()).toBe(0);
  });

  it("resumo avisa os dias do motoboy sem fechamento", async () => {
    const c = await cenario();
    const { de, ate } = periodoDoCiclo("SEMANA", c.hoje);
    const r = await resumoPagamentos(prisma, de, ate);
    expect(r.motoboys[0].diasSemFechamento).toHaveLength(1);
  });
});
