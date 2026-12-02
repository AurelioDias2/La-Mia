import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { registrarPedido } from "../lib/delivery-pedidos";
import { criarMaquininha, devolverMaquininha, entregarMaquininha } from "../lib/delivery-maquininhas";
import { estornarMovimento, fecharCaixa, saldoDoCaixa } from "../lib/delivery-caixa";
import { encerrarExpediente, fecharMotoboy, reabrirExpediente, apagarExpedienteDeTeste } from "../lib/delivery-fechamento";
import { baixarPendencia, criarPendencia, listarPendencias, receberDinheiroPendencia, resolverPendencia } from "../lib/delivery-pendencias";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
let n = 0;
type K = "COMANDA" | "CAIXA_ABERTURA" | "CAIXA_FECHAMENTO" | "CAIXA_MOVIMENTO";
const foto = async (u: string, kind: K) => (await salvarEvidencia(prisma, { kind, data: Buffer.concat([JPEG, Buffer.from(String(++n))]), uploadedById: u })).id;
const DIA1 = new Date(Date.UTC(2026, 11, 1));
const DIA2 = new Date(Date.UTC(2026, 11, 2));

async function cenario() {
  const adm = await criarDiretor();
  const ze = await criarMotoboy(prisma, adm.id, { fullName: "Zé", modality: "FIXO" });
  const beto = await criarMotoboy(prisma, adm.id, { fullName: "Beto", modality: "FIXO" });
  const farol = await criarBairro(prisma, adm.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
  const dia1 = await abrirExpediente(prisma, { userId: adm.id, businessDate: DIA1, openingCashCents: 5000, evidenceId: await foto(adm.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id, beto.id] });
  const pedir = async (shiftId: string, motoboyId: string, numero: string) =>
    registrarPedido(prisma, { userId: adm.id, shiftId, motoboyId, neighborhoodId: farol.id, source: "IFOOD", evidenceId: await foto(adm.id, "COMANDA"), orderNumber: numero, customerName: "Maria", typedFeeCents: null });
  const fecharDia = async (shiftId: string, contado: number) => fecharCaixa(prisma, { userId: adm.id, shiftId, countedCents: contado, evidenceId: await foto(adm.id, "CAIXA_FECHAMENTO"), divergenceReason: "teste" });
  return { adm, ze, beto, farol, dia1, pedir, fecharDia };
}
type C = Awaited<ReturnType<typeof cenario>>;
const abrirDia2 = async (c: C) => abrirExpediente(prisma, { userId: c.adm.id, businessDate: DIA2, openingCashCents: 5000, evidenceId: await foto(c.adm.id, "CAIXA_ABERTURA"), motoboyIds: [c.ze.id, c.beto.id], divergenceNote: "teste" });

describe("pendências com motoboys (o que ficou em aberto)", () => {
  beforeEach(resetDb);

  it("dinheiro que ficou na rua: cobra no dia seguinte, aceita em partes, entra no caixa e o estorno reabre a dívida", async () => {
    const c = await cenario();
    await expect(criarPendencia(prisma, { userId: c.adm.id, shiftId: c.dia1.id, motoboyId: c.ze.id, kind: "DINHEIRO", amountCents: 0 })).rejects.toMatchObject({ codigo: "VALOR_INVALIDO" });
    const p = await criarPendencia(prisma, { userId: c.adm.id, shiftId: c.dia1.id, motoboyId: c.ze.id, kind: "DINHEIRO", amountCents: 7000, note: "troco do pedido 12" });
    expect(p).toMatchObject({ status: "ABERTA", auto: false });

    await c.fecharDia(c.dia1.id, 5000);
    await encerrarExpediente(prisma, { userId: c.adm.id, shiftId: c.dia1.id });
    const dia2 = await abrirDia2(c);

    const l = await listarPendencias(prisma);
    expect(l).toMatchObject({ total: 1, devidoCents: 7000 });
    expect(l.porMotoboy[0]).toMatchObject({ nome: "Zé", devidoCents: 7000 });
    expect(l.porMotoboy[0].mensagem).toContain("R$ 70,00");
    expect(l.porMotoboy[0].mensagem).toContain("01/12");

    // parte do dinheiro
    const r1 = await receberDinheiroPendencia(prisma, { userId: c.adm.id, pendencyId: p.id, shiftId: dia2.id, amountCents: 3000, evidenceId: await foto(c.adm.id, "CAIXA_MOVIMENTO") });
    expect(r1.movimento).toMatchObject({ kind: "ENTRADA", category: "DINHEIRO_MOTOBOY", amountCents: 3000, pendencyId: p.id, motoboyId: c.ze.id });
    expect(r1.pendencia).toMatchObject({ status: "ABERTA" });
    expect((await listarPendencias(prisma)).porMotoboy[0]).toMatchObject({ devidoCents: 4000 });
    expect((await saldoDoCaixa(prisma, dia2.id)).esperadoCents).toBe(8000);

    // mais do que deve é recusado
    await expect(receberDinheiroPendencia(prisma, { userId: c.adm.id, pendencyId: p.id, shiftId: dia2.id, amountCents: 4001, evidenceId: await foto(c.adm.id, "CAIXA_MOVIMENTO") })).rejects.toMatchObject({ codigo: "VALOR_ACIMA" });

    const r2 = await receberDinheiroPendencia(prisma, { userId: c.adm.id, pendencyId: p.id, shiftId: dia2.id, amountCents: 4000, evidenceId: await foto(c.adm.id, "CAIXA_MOVIMENTO") });
    expect(r2.pendencia).toMatchObject({ status: "RESOLVIDA" });
    expect((await listarPendencias(prisma)).total).toBe(0);

    // estornou um recebimento: a dívida volta
    await estornarMovimento(prisma, { userId: c.adm.id, movementId: r2.movimento.id, reason: "lançado errado" });
    const volta = await listarPendencias(prisma);
    expect(volta).toMatchObject({ total: 1, devidoCents: 4000 });
  });

  it("ao encerrar o dia, maquininha na rua e motoboy sem fechar viram pendência sozinhas (sem duplicar) e somem quando resolvidos", async () => {
    const c = await cenario();
    await c.pedir(c.dia1.id, c.ze.id, "1");
    await c.pedir(c.dia1.id, c.beto.id, "2");
    const maq = await criarMaquininha(prisma, c.adm.id, { label: "Stone 1" });
    await entregarMaquininha(prisma, { userId: c.adm.id, machineId: maq.id, motoboyId: c.ze.id, shiftId: c.dia1.id });
    await fecharMotoboy(prisma, { userId: c.adm.id, shiftId: c.dia1.id, motoboyId: c.beto.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 2800 } as any);
    await c.fecharDia(c.dia1.id, 5000);

    // encerra mesmo assim (com justificativa): Zé ficou com a maquininha e não fechou
    await encerrarExpediente(prisma, { userId: c.adm.id, shiftId: c.dia1.id, confirmarPendencias: true, note: "Zé foi na última rota e não voltou" });
    let abertas = await prisma.motoboyPendency.findMany({ where: { status: "ABERTA" }, orderBy: { kind: "asc" } });
    expect(abertas.map((x) => [x.kind, x.auto])).toEqual([["MAQUININHA", true], ["PRESTAR_CONTA", true]]);
    expect(abertas.every((x) => x.motoboyId === c.ze.id)).toBe(true);
    expect(abertas.find((x) => x.kind === "MAQUININHA")!.description).toContain("Stone 1");

    // devolver a maquininha resolve a pendência dela
    await devolverMaquininha(prisma, { userId: c.adm.id, machineId: maq.id });
    abertas = await prisma.motoboyPendency.findMany({ where: { status: "ABERTA" } });
    expect(abertas.map((x) => x.kind)).toEqual(["PRESTAR_CONTA"]);

    // Administração reabre o dia: as automáticas saem; o Zé é fechado; ao encerrar de novo nada fica em aberto
    await reabrirExpediente(prisma, { userId: c.adm.id, shiftId: c.dia1.id, reason: "Zé chegou e vai fechar" });
    expect(await prisma.motoboyPendency.count({ where: { status: "ABERTA" } })).toBe(0);
    await fecharMotoboy(prisma, { userId: c.adm.id, shiftId: c.dia1.id, motoboyId: c.ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 2800 } as any);
    await c.fecharDia(c.dia1.id, 5000);
    await encerrarExpediente(prisma, { userId: c.adm.id, shiftId: c.dia1.id });
    expect(await prisma.motoboyPendency.count({ where: { status: "ABERTA" } })).toBe(0);
  });

  it("comanda/prestar conta se resolvem com um clique; baixa é com motivo; dinheiro não se resolve sem receber", async () => {
    const c = await cenario();
    await expect(criarPendencia(prisma, { userId: c.adm.id, shiftId: c.dia1.id, motoboyId: c.ze.id, kind: "COMANDA" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    const com = await criarPendencia(prisma, { userId: c.adm.id, shiftId: c.dia1.id, motoboyId: c.ze.id, kind: "COMANDA", orderRef: "#45" });
    const din = await criarPendencia(prisma, { userId: c.adm.id, shiftId: c.dia1.id, motoboyId: c.beto.id, kind: "DINHEIRO", amountCents: 2500 });
    expect(com.description).toContain("#45");

    await expect(resolverPendencia(prisma, { userId: c.adm.id, pendencyId: din.id })).rejects.toMatchObject({ codigo: "USE_RECEBER" });
    expect(await resolverPendencia(prisma, { userId: c.adm.id, pendencyId: com.id, note: "entregou a comanda" })).toMatchObject({ status: "RESOLVIDA", resolutionNote: "entregou a comanda" });
    await expect(resolverPendencia(prisma, { userId: c.adm.id, pendencyId: com.id })).rejects.toMatchObject({ codigo: "PENDENCIA_FECHADA" });

    await expect(baixarPendencia(prisma, { userId: c.adm.id, pendencyId: din.id, reason: "ok" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    expect(await baixarPendencia(prisma, { userId: c.adm.id, pendencyId: din.id, reason: "Descontado do pagamento da semana" })).toMatchObject({ status: "BAIXADA" });
    const l = await listarPendencias(prisma);
    expect(l.total).toBe(0);
    expect(l.historico.map((h) => h.situacao).sort()).toEqual(["BAIXADA", "RESOLVIDA"]);
    expect(await prisma.auditLog.count({ where: { action: "MOTOBOY_PENDENCY_WRITTEN_OFF" } })).toBe(1);
  });

  it("apagar um dia de teste leva junto as pendências dele", async () => {
    const c = await cenario();
    await criarPendencia(prisma, { userId: c.adm.id, shiftId: c.dia1.id, motoboyId: c.ze.id, kind: "PRESTAR_CONTA" });
    await apagarExpedienteDeTeste(prisma, { userId: c.adm.id, shiftId: c.dia1.id, confirmacao: "APAGAR" });
    expect(await prisma.motoboyPendency.count()).toBe(0);
  });
});
