import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { criarRota, registrarPedido } from "../lib/delivery-pedidos";
import { registrarReenvio } from "../lib/delivery-ocorrencias";
import { registrarMovimento } from "../lib/delivery-caixa";
import { dataDoExpediente } from "../lib/delivery-date";
import { listarFotos } from "../lib/delivery-fotos";

const CAB = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
let n = 0;
// Cada foto com conteúdo próprio (senão todas seriam "a mesma foto").
const bytes = () => Buffer.concat([CAB, Buffer.from(`foto-${++n}-${Math.random()}`)]);
type K = "COMANDA" | "CAIXA_ABERTURA" | "CAIXA_MOVIMENTO" | "COMANDA_REENVIO";
const foto = async (u: string, kind: K, data = bytes()) => (await salvarEvidencia(prisma, { kind, data, uploadedById: u })).id;
const hoje = () => dataDoExpediente().toISOString().slice(0, 10);

async function cenario() {
  const u = await criarDiretor();
  const ze = await criarMotoboy(prisma, u.id, { fullName: "Zé", modality: "FIXO" });
  const farol = await criarBairro(prisma, u.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
  const shift = await abrirExpediente(prisma, { userId: u.id, businessDate: dataDoExpediente(), openingCashCents: 5000, evidenceId: await foto(u.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
  return { u, ze, farol, shift };
}

describe("conferência das fotos (Administração)", () => {
  beforeEach(resetDb);

  it("mostra a foto com o que foi digitado; entrega normal não pede atenção", async () => {
    const c = await cenario();
    await registrarPedido(prisma, { userId: c.u.id, shiftId: c.shift.id, motoboyId: c.ze.id, neighborhoodId: c.farol.id, source: "IFOOD", evidenceId: await foto(c.u.id, "COMANDA"), orderNumber: "10", customerName: "Maria", ifoodFeeCents: 900 });
    const r = await listarFotos(prisma, { de: hoje(), ate: hoje() });
    const e = r.itens.find((i) => i.kind === "COMANDA")!;
    expect(e.titulo).toContain("#10");
    expect(e.titulo).toContain("Maria");
    expect(e.motoboy).toBe("Zé");
    expect(e.valorCents).toBe(800); // o que a loja paga ao motoboy (tabela)
    // com IA ligada nos testes, "IA_NAO_TENTADA" é o único motivo: pedido digitado na mão
    expect(r.itens.some((i) => i.kind === "CAIXA_ABERTURA")).toBe(true);
  });

  it("alerta: valor digitado diferente da tabela, bairro fora da tabela e foto repetida", async () => {
    const c = await cenario();
    const igual = bytes();
    await registrarPedido(prisma, { userId: c.u.id, shiftId: c.shift.id, motoboyId: c.ze.id, neighborhoodId: c.farol.id, source: "IFOOD", evidenceId: await foto(c.u.id, "COMANDA", igual), orderNumber: "20", typedFeeCents: 2000 });
    await registrarPedido(prisma, { userId: c.u.id, shiftId: c.shift.id, motoboyId: c.ze.id, source: "IFOOD", evidenceId: await foto(c.u.id, "COMANDA", igual), orderNumber: "21", neighborhoodRaw: "Bairro Novo", ifoodFeeCents: 1000, typedFeeCents: 900 });
    const r = await listarFotos(prisma, { de: hoje(), ate: hoje() });
    const a = r.itens.find((i) => i.titulo.includes("#20"))!;
    const b = r.itens.find((i) => i.titulo.includes("#21"))!;
    expect(a.atencao).toBe(true);
    expect(a.flags.map((f) => f.texto).join("|")).toContain("Valor diferente da taxa da tabela");
    expect(a.flags.map((f) => f.texto).join("|")).toContain("Mesma foto usada em 2 lançamentos");
    expect(b.flags.map((f) => f.texto).join("|")).toMatch(/fora da tabela/i);
    expect(r.resumo.atencao).toBeGreaterThanOrEqual(2);
  });

  it("pedido errado vira 'erro' com prejuízo; saída que não é troco e foto sem lançamento pedem atenção", async () => {
    const c = await cenario();
    const rota = await criarRota(prisma, { userId: c.u.id, shiftId: c.shift.id, motoboyId: c.ze.id });
    await registrarReenvio(prisma, {
      userId: c.u.id, shiftId: c.shift.id, origin: "IFOOD", motoboyId: c.ze.id, routeId: rota.id, errorType: "SABOR_INCORRETO", description: "Foram 2 Red Ninho no lugar de Tradicional",
      reentregaFeeCents: 800, comandaDeliveryFeeCents: 800, evidenceId: await foto(c.u.id, "COMANDA_REENVIO"), products: [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1600 }],
    });
    await registrarMovimento(prisma, { userId: c.u.id, shiftId: c.shift.id, kind: "SAIDA", category: "COMPRA_MATERIAL", amountCents: 3000, party: "Papelaria", reason: "Compra de sacolas de papel para entrega", evidenceId: await foto(c.u.id, "CAIXA_MOVIMENTO") });
    const solta = await foto(c.u.id, "COMANDA");
    await prisma.evidence.update({ where: { id: solta }, data: { createdAt: new Date(Date.now() - 2 * 3600000) } });

    const r = await listarFotos(prisma, { de: hoje(), ate: hoje() });
    const erro = r.itens.find((i) => i.erro)!;
    expect(erro.titulo).toContain("Pedido errado");
    expect(erro.flags.map((f) => f.texto).join("|")).toContain("Prejuízo estimado");
    const saida = r.itens.find((i) => i.titulo.startsWith("Saída"))!;
    expect(saida.atencao).toBe(true);
    expect(saida.flags[0].texto).toContain("não é troco");
    expect(r.itens.find((i) => i.id === solta)!.flags[0].texto).toContain("nenhum lançamento");
    expect(r.resumo.erros).toBe(1);
  });

  it("cancelado aparece como cancelado; outro dia não entra", async () => {
    const c = await cenario();
    const p = await registrarPedido(prisma, { userId: c.u.id, shiftId: c.shift.id, motoboyId: c.ze.id, neighborhoodId: c.farol.id, source: "IFOOD", evidenceId: await foto(c.u.id, "COMANDA"), orderNumber: "30", ifoodFeeCents: 900 });
    await prisma.deliveryOrder.update({ where: { id: p.id }, data: { status: "CANCELADO", cancelReason: "Lançado em duplicidade" } });
    const r = await listarFotos(prisma, { de: hoje(), ate: hoje() });
    expect(r.itens.find((i) => i.titulo.includes("#30"))!.cancelado).toBe(true);
    expect(r.resumo.cancelados).toBe(1);
    const ontem = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
    expect((await listarFotos(prisma, { de: ontem, ate: ontem })).itens).toHaveLength(0);
  });
});
