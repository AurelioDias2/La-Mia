import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { registrarPedido, trocarMotoboyDaEntrega } from "../lib/delivery-pedidos";
import { criarSolicitacao, resolverSolicitacao } from "../lib/delivery-solicitacoes";
import { dataDoExpediente } from "../lib/delivery-date";
import { acrescentarExtraDirecao, resumoOcorrencias } from "../lib/delivery-ocorrencias";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
type K = "TAXA_EXTRA" | "CAIXA_ABERTURA" | "COMANDA";
const foto = async (u: string, kind: K) => (await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: u })).id;

async function cenario() {
  const adm = await criarDiretor();
  const atendente = await criarDiretor();
  const ze = await criarMotoboy(prisma, adm.id, { fullName: "Zé", modality: "FIXO" });
  const shift = await abrirExpediente(prisma, { userId: atendente.id, businessDate: dataDoExpediente(), openingCashCents: 5000, evidenceId: await foto(atendente.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
  return { adm, atendente, ze, shift };
}

describe("adicional do motoboy: a equipe pede, só a Administração libera", () => {
  beforeEach(resetDb);

  it("pedir não coloca nada no pagamento; liberar cria a taxa extra aprovada", async () => {
    const c = await cenario();
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "ADICIONAL_MOTOBOY", targetId: c.ze.id, extraReason: "ENTREGA_DIVERGENTE", requestedCents: 700, message: "Cliente mudou o endereço, rodou mais 4 km", evidenceId: await foto(c.atendente.id, "TAXA_EXTRA"), orderRef: "88" });
    expect(s.status).toBe("PENDENTE");
    expect(s.summary).toContain("Zé");
    expect(s.summary).toContain("R$");
    expect(await prisma.extraFee.count()).toBe(0);
    expect((await resumoOcorrencias(prisma, c.shift.id)).taxasExtrasCents).toBe(0);

    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "APROVAR" });
    const f = await prisma.extraFee.findFirstOrThrow();
    expect(f).toMatchObject({ motoboyId: c.ze.id, shiftId: c.shift.id, reason: "ENTREGA_DIVERGENTE", registeredCents: 700, requestedCents: 700, reviewStatus: "APROVADO", createdById: c.atendente.id, orderRef: "88", status: "ATIVO" });
    expect((await resumoOcorrencias(prisma, c.shift.id)).taxasExtrasCents).toBe(700);
    await expect(resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "APROVAR" })).rejects.toMatchObject({ codigo: "JA_RESOLVIDA" });
  });

  it("recusar exige motivo e não cria nada", async () => {
    const c = await cenario();
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "ADICIONAL_MOTOBOY", targetId: c.ze.id, extraReason: "ESPERA_ADICIONAL", requestedCents: 500, message: "Esperou 20 minutos", evidenceId: await foto(c.atendente.id, "TAXA_EXTRA") });
    await expect(resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "RECUSAR" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "RECUSAR", note: "Não combinado" });
    expect(await prisma.extraFee.count()).toBe(0);
    expect((await prisma.deliveryChangeRequest.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("RECUSADA");
  });

  it("valida valor, motivo, justificativa, foto e expediente", async () => {
    const c = await cenario();
    const base = { userId: c.atendente.id, kind: "ADICIONAL_MOTOBOY" as const, targetId: c.ze.id, extraReason: "ESPERA_ADICIONAL", requestedCents: 500, message: "Esperou 20 minutos" };
    await expect(criarSolicitacao(prisma, { ...base, evidenceId: null })).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    await expect(criarSolicitacao(prisma, { ...base, requestedCents: 0, evidenceId: await foto(c.atendente.id, "TAXA_EXTRA") })).rejects.toMatchObject({ codigo: "VALOR_INVALIDO" });
    await expect(criarSolicitacao(prisma, { ...base, extraReason: "QUALQUER", evidenceId: await foto(c.atendente.id, "TAXA_EXTRA") })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(criarSolicitacao(prisma, { ...base, message: "x", evidenceId: await foto(c.atendente.id, "TAXA_EXTRA") })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    // foto de outra pessoa não vale
    await expect(criarSolicitacao(prisma, { ...base, evidenceId: await foto(c.adm.id, "TAXA_EXTRA") })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    // a mesma foto não vale em dois pedidos
    const f = await foto(c.atendente.id, "TAXA_EXTRA");
    await criarSolicitacao(prisma, { ...base, evidenceId: f });
    await expect(criarSolicitacao(prisma, { ...base, evidenceId: f })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    // dois pedidos pro mesmo motoboy no dia são permitidos (fotos diferentes)
    await criarSolicitacao(prisma, { ...base, evidenceId: await foto(c.atendente.id, "TAXA_EXTRA") });
    expect(await prisma.deliveryChangeRequest.count({ where: { kind: "ADICIONAL_MOTOBOY" } })).toBe(2);
  });
  it("a Administração pode liberar um valor diferente do pedido (pra mais ou pra menos); o pedido fica guardado", async () => {
    const c = await cenario();
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "ADICIONAL_MOTOBOY", targetId: c.ze.id, extraReason: "ENTREGA_DIVERGENTE", requestedCents: 500, message: "Site mostrou valor menor que a taxa", evidenceId: await foto(c.atendente.id, "TAXA_EXTRA") });
    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "APROVAR", valueCents: 900 });
    const f = await prisma.extraFee.findFirstOrThrow();
    expect(f).toMatchObject({ requestedCents: 500, registeredCents: 900, reviewStatus: "APROVADO" });
    expect((await resumoOcorrencias(prisma, c.shift.id)).taxasExtrasCents).toBe(900);
    const r = await prisma.deliveryChangeRequest.findUniqueOrThrow({ where: { id: s.id } });
    expect(r.resolutionNote).toContain("valor liberado");
  });
  it("a Direção acrescenta valor extra direto: sem foto nem justificativa, já aprovado e contando no pagamento", async () => {
    const c = await cenario();
    await expect(acrescentarExtraDirecao(prisma, { adminId: c.adm.id, shiftId: c.shift.id, motoboyId: c.ze.id, reason: "ENTREGA_DIVERGENTE", cents: 0 })).rejects.toMatchObject({ codigo: "VALOR_INVALIDO" });
    const f = await acrescentarExtraDirecao(prisma, { adminId: c.adm.id, shiftId: c.shift.id, motoboyId: c.ze.id, reason: "ENTREGA_DIVERGENTE", cents: 400, orderRef: "site 12" });
    expect(f).toMatchObject({ evidenceId: null, reviewStatus: "APROVADO", registeredCents: 400, createdById: c.adm.id, description: "Lançado pela Direção" });
    // com foto também funciona
    await acrescentarExtraDirecao(prisma, { adminId: c.adm.id, shiftId: c.shift.id, motoboyId: c.ze.id, reason: "OUTRA", cents: 100, description: "Chuva forte", evidenceId: await foto(c.adm.id, "TAXA_EXTRA") });
    expect((await resumoOcorrencias(prisma, c.shift.id)).taxasExtrasCents).toBe(500);
  });
  it("a Administração passa a entrega pro motoboy certo: vai pra rota dele, valor e foto continuam, e o fechamento é refeito", async () => {
    const c = await cenario();
    const ana = await criarMotoboy(prisma, c.adm.id, { fullName: "Ana", modality: "FIXO" });
    const farol = await criarBairro(prisma, c.adm.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
    const p = await registrarPedido(prisma, { userId: c.atendente.id, shiftId: c.shift.id, motoboyId: c.ze.id, neighborhoodId: farol.id, source: "IFOOD", evidenceId: await foto(c.atendente.id, "COMANDA"), orderNumber: "55", customerName: "Maria", ifoodFeeCents: 1000 });
    await expect(trocarMotoboyDaEntrega(prisma, { userId: c.adm.id, orderId: p.id, motoboyId: c.ze.id })).rejects.toMatchObject({ codigo: "SEM_MUDANCA" });
    const novo = await trocarMotoboyDaEntrega(prisma, { userId: c.adm.id, orderId: p.id, motoboyId: ana.id, reason: "Lancei no Zé sem querer" });
    expect(novo).toMatchObject({ motoboyId: ana.id, internalFeeCents: 800, evidenceId: p.evidenceId, status: "ATIVO" });
    const rota = await prisma.deliveryRoute.findUniqueOrThrow({ where: { id: novo.routeId! } });
    expect(rota.motoboyId).toBe(ana.id);
    expect(novo.reviewReasons.some((x) => x.startsWith("MOTOBOY_TROCADO_ADM:"))).toBe(true);
    expect(await prisma.deliveryShiftMotoboy.count({ where: { shiftId: c.shift.id, motoboyId: ana.id } })).toBe(1);
    // entrega cancelada não troca
    await prisma.deliveryOrder.update({ where: { id: p.id }, data: { status: "CANCELADO" } });
    await expect(trocarMotoboyDaEntrega(prisma, { userId: c.adm.id, orderId: p.id, motoboyId: c.ze.id })).rejects.toMatchObject({ codigo: "JA_CANCELADO" });
  });
});
