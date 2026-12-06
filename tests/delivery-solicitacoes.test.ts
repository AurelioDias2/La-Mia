import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { registrarPedido } from "../lib/delivery-pedidos";
import { fecharCaixa, registrarMovimento, saldoDoCaixa } from "../lib/delivery-caixa";
import { criarSolicitacao, listarSolicitacoes, resolverSolicitacao } from "../lib/delivery-solicitacoes";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const HOJE = new Date(Date.UTC(2026, 11, 1));
type K = "COMANDA" | "CAIXA_ABERTURA" | "CAIXA_MOVIMENTO" | "CAIXA_FECHAMENTO";
const foto = async (u: string, kind: K) => (await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: u })).id;

async function cenario() {
  const adm = await criarDiretor();
  const atendente = await criarDiretor(); // só precisa ser um usuário diferente do admin pro registro
  const ze = await criarMotoboy(prisma, adm.id, { fullName: "Zé", modality: "FIXO" });
  const farol = await criarBairro(prisma, adm.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
  const shift = await abrirExpediente(prisma, { userId: atendente.id, businessDate: HOJE, openingCashCents: 5000, evidenceId: await foto(atendente.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
  const pedido = await registrarPedido(prisma, { userId: atendente.id, shiftId: shift.id, motoboyId: ze.id, neighborhoodId: farol.id, source: "IFOOD", evidenceId: await foto(atendente.id, "COMANDA"), orderNumber: "77", customerName: "Maria", ifoodFeeCents: 1000 });
  return { adm, atendente, ze, shift, pedido };
}

describe("pedido de correção (quem só registra não cancela)", () => {
  beforeEach(resetDb);

  it("pedido guarda a descrição do lançamento e a mensagem; um pendente por lançamento", async () => {
    const c = await cenario();
    await expect(criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CANCELAR_PEDIDO", targetId: c.pedido.id, message: "x" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CANCELAR_PEDIDO", targetId: c.pedido.id, message: "Lancei o pedido duas vezes" });
    expect(s.status).toBe("PENDENTE");
    expect(s.summary).toContain("#77");
    expect(s.summary).toContain("Maria");
    expect(s.summary).toContain("Zé");
    await expect(criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CANCELAR_PEDIDO", targetId: c.pedido.id, message: "De novo, por favor" })).rejects.toMatchObject({ codigo: "SOLICITACAO_JA_ENVIADA" });
    // o pedido continua ativo até a Administração decidir
    expect((await prisma.deliveryOrder.findUniqueOrThrow({ where: { id: c.pedido.id } })).status).toBe("ATIVO");
  });

  it("aprovar executa o cancelamento com o texto da pessoa como motivo; nada é apagado", async () => {
    const c = await cenario();
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CANCELAR_PEDIDO", targetId: c.pedido.id, message: "Lancei o pedido duas vezes" });
    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "APROVAR" });
    const p = await prisma.deliveryOrder.findUniqueOrThrow({ where: { id: c.pedido.id } });
    expect(p).toMatchObject({ status: "CANCELADO", cancelReason: "Lancei o pedido duas vezes", cancelledById: c.adm.id });
    expect((await prisma.deliveryChangeRequest.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("APROVADA");
    await expect(resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "APROVAR" })).rejects.toMatchObject({ codigo: "JA_RESOLVIDA" });
    await expect(criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CANCELAR_PEDIDO", targetId: c.pedido.id, message: "Cancelar de novo" })).rejects.toMatchObject({ codigo: "JA_CANCELADO" });
  });

  it("recusar exige motivo e não mexe no lançamento; depois dá pra pedir de novo", async () => {
    const c = await cenario();
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CANCELAR_PEDIDO", targetId: c.pedido.id, message: "Acho que está errado" });
    await expect(resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "RECUSAR" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "RECUSAR", note: "Está certo, conferi a foto" });
    expect((await prisma.deliveryOrder.findUniqueOrThrow({ where: { id: c.pedido.id } })).status).toBe("ATIVO");
    await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "CANCELAR_PEDIDO", targetId: c.pedido.id, message: "Mandei foto errada mesmo" });
  });

  it("estorno de lançamento do caixa: aprovar devolve o saldo; se o caixa está fechado, não executa e continua pendente", async () => {
    const c = await cenario();
    const mov = await registrarMovimento(prisma, { userId: c.atendente.id, shiftId: c.shift.id, kind: "SAIDA", category: "TROCO_ENTREGA", amountCents: 2000, party: "Zé", reason: "Troco R$ 50", evidenceId: await foto(c.atendente.id, "CAIXA_MOVIMENTO") });
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "ESTORNAR_MOVIMENTO", targetId: mov.id, message: "Digitei o valor errado" });
    expect(s.summary).toContain("Saída");
    await fecharCaixa(prisma, { userId: c.atendente.id, shiftId: c.shift.id, countedCents: 3000, evidenceId: await foto(c.atendente.id, "CAIXA_FECHAMENTO") });
    await expect(resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "APROVAR" })).rejects.toMatchObject({ codigo: "CAIXA_FECHADO" });
    expect((await prisma.deliveryChangeRequest.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("PENDENTE");
    expect((await saldoDoCaixa(prisma, c.shift.id)).esperadoCents).toBe(3000);
  });

  it("troca de motoboy: a equipe escolhe o motoboy certo; só a aprovação move a entrega", async () => {
    const c = await cenario();
    const joao = await criarMotoboy(prisma, c.adm.id, { fullName: "João", modality: "FIXO" });
    await expect(criarSolicitacao(prisma, { userId: c.atendente.id, kind: "TROCAR_MOTOBOY", targetId: c.pedido.id, message: "", newMotoboyId: null })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(criarSolicitacao(prisma, { userId: c.atendente.id, kind: "TROCAR_MOTOBOY", targetId: c.pedido.id, message: "", newMotoboyId: c.ze.id })).rejects.toMatchObject({ codigo: "SEM_MUDANCA" });
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "TROCAR_MOTOBOY", targetId: c.pedido.id, message: "", newMotoboyId: joao.id });
    expect(s).toMatchObject({ status: "PENDENTE", newMotoboyId: joao.id });
    expect(s.summary).toContain("João");
    // ainda não mexeu
    expect((await prisma.deliveryOrder.findUniqueOrThrow({ where: { id: c.pedido.id } })).motoboyId).toBe(c.ze.id);
    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "APROVAR" });
    const p = await prisma.deliveryOrder.findUniqueOrThrow({ where: { id: c.pedido.id } });
    expect(p.motoboyId).toBe(joao.id);
    expect(p.internalFeeCents).toBe(800);
    expect((await prisma.deliveryChangeRequest.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("APROVADA");
  });

  it("troca de motoboy recusada não mexe na entrega", async () => {
    const c = await cenario();
    const joao = await criarMotoboy(prisma, c.adm.id, { fullName: "João", modality: "FIXO" });
    const s = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "TROCAR_MOTOBOY", targetId: c.pedido.id, message: "Foi o João que levou", newMotoboyId: joao.id });
    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: s.id, decisao: "RECUSAR", note: "Quem levou foi o Zé" });
    expect((await prisma.deliveryOrder.findUniqueOrThrow({ where: { id: c.pedido.id } })).motoboyId).toBe(c.ze.id);
  });

  it("pedido livre não tem alvo (vários permitidos) e a lista mostra quem pediu", async () => {
    const c = await cenario();
    const a = await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "OUTRO", message: "Lancei o caixa errado hoje cedo" });
    await criarSolicitacao(prisma, { userId: c.atendente.id, kind: "OUTRO", message: "Preciso trocar o nome de um motoboy" });
    await resolverSolicitacao(prisma, { adminId: c.adm.id, id: a.id, decisao: "APROVAR", note: "Corrigido por fora" });
    const l = await listarSolicitacoes(prisma);
    expect(l).toHaveLength(2);
    expect(l[0].status).toBe("PENDENTE"); // pendentes primeiro
    expect(l[0].solicitante).toBeTruthy();
    expect((await listarSolicitacoes(prisma, { somentePendentes: true })).length).toBe(1);
    expect((await listarSolicitacoes(prisma, { userId: c.adm.id })).length).toBe(0);
  });
});
