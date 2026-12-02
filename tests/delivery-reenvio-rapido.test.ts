import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { criarRota, registrarPedido } from "../lib/delivery-pedidos";
import { lerReenvioRapido, marcarReenvioVisto, pedirAjusteReenvio, registrarReenvioRapido, aprovarReenvio } from "../lib/delivery-ocorrencias";
import { analisarErros, analisarPeriodo } from "../lib/delivery-analises";
import { operacaoDeHoje } from "../lib/delivery-operacao";
import { dataDoExpediente } from "../lib/delivery-date";

let n = 0;
const bytes = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`rr-${++n}-${Math.random()}`)]);

async function cenario() {
  const u = await criarDiretor();
  const ze = await criarMotoboy(prisma, u.id, { fullName: "Zé", modality: "FIXO" });
  const beto = await criarMotoboy(prisma, u.id, { fullName: "Beto", modality: "FIXO" });
  const farol = await criarBairro(prisma, u.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
  const hoje = dataDoExpediente();
  const foto = async (kind: any) => (await salvarEvidencia(prisma, { kind, data: bytes(), uploadedById: u.id })).id;
  const shift = await abrirExpediente(prisma, { userId: u.id, businessDate: hoje, openingCashCents: 5000, evidenceId: await foto("CAIXA_ABERTURA"), motoboyIds: [ze.id, beto.id] });
  const rota = await criarRota(prisma, { userId: u.id, shiftId: shift.id, motoboyId: beto.id });
  const pedido = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: beto.id, routeId: rota.id, neighborhoodId: farol.id, source: "IFOOD", evidenceId: await foto("COMANDA"), orderNumber: "55", customerName: "Maria", ifoodFeeCents: 900 });
  return { u, ze, beto, shift, pedido, foto, hoje };
}

describe("reenvio rápido (botão na própria entrega)", () => {
  beforeEach(resetDb);

  it("puxa os dados do pedido, cria a rota do motoboy do reenvio e a taxa DIGITADA vai pro motoboy do reenvio", async () => {
    const c = await cenario();
    const inc = await registrarReenvioRapido(prisma, { userId: c.u.id, shiftId: c.shift.id, evidenceId: await c.foto("COMANDA_REENVIO"), motoboyId: c.ze.id, qtyWrong: 2, reentregaFeeCents: 800, originalOrderId: c.pedido.id, involvedName: "Ainda não identificado" });
    expect(inc).toMatchObject({ origin: "IFOOD", originalOrderNumber: "55", customerName: "Maria", originalMotoboyId: c.beto.id, motoboyId: c.ze.id, quickEntry: true, reentregaFeeCents: 800, involvedName: null });
    expect(inc.reviewReasons).toEqual(["NOVO_REENVIO"]); // sem pendência de IA/preço: isso vem depois
    expect(inc.reviewStatus).toBe("PENDENTE");
    expect(inc.products[0]).toMatchObject({ name: "Cookies errados", qtyAffected: 2 });
    expect(await prisma.deliveryRoute.count({ where: { shiftId: c.shift.id, motoboyId: c.ze.id } })).toBe(1);

    // fechamento: a taxa vai pra quem refez (Zé), não pra quem levou errado (Beto)
    const a = await analisarPeriodo(prisma, c.hoje, c.hoje);
    expect(a.motoboys.find((m) => m.nome === "Zé")!.reentregaCents).toBe(800);
    expect(a.motoboys.find((m) => m.nome === "Beto")!.reentregaCents).toBe(0);
  });

  it("exige foto, quantidade e taxa; reaproveita a rota aberta; pedido sem cadastro pede a origem", async () => {
    const c = await cenario();
    const base = { userId: c.u.id, shiftId: c.shift.id, motoboyId: c.ze.id, qtyWrong: 1, reentregaFeeCents: 800, originalOrderId: c.pedido.id };
    await expect(registrarReenvioRapido(prisma, { ...base, evidenceId: null })).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    await expect(registrarReenvioRapido(prisma, { ...base, evidenceId: await c.foto("COMANDA_REENVIO"), qtyWrong: 0 })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(registrarReenvioRapido(prisma, { ...base, evidenceId: await c.foto("COMANDA_REENVIO"), reentregaFeeCents: null })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await registrarReenvioRapido(prisma, { ...base, evidenceId: await c.foto("COMANDA_REENVIO") });
    await registrarReenvioRapido(prisma, { ...base, evidenceId: await c.foto("COMANDA_REENVIO"), originalOrderId: null, origin: "SITE_PROPRIO", originalOrderNumber: "X9" });
    expect(await prisma.deliveryRoute.count({ where: { shiftId: c.shift.id, motoboyId: c.ze.id } })).toBe(1); // mesma rota
    await expect(registrarReenvioRapido(prisma, { ...base, evidenceId: await c.foto("COMANDA_REENVIO"), originalOrderId: null })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
  });

  it("leitura em segundo plano: taxa lida diferente aparece pra Administração; digitada continua valendo; estima o valor dos cookies", async () => {
    const c = await cenario();
    const inc = await registrarReenvioRapido(prisma, { userId: c.u.id, shiftId: c.shift.id, evidenceId: await c.foto("COMANDA_REENVIO"), motoboyId: c.ze.id, qtyWrong: 2, reentregaFeeCents: 800, originalOrderId: c.pedido.id });
    const lido = await lerReenvioRapido(prisma, {
      incidentId: inc.id,
      executor: async () => ({ items: [{ name: "Red Ninho", quantity: 4, unitPrice: "16,00", lineTotal: "64,00" }], deliveryFee: "10,00", orderNumber: "55", customerName: null, channel: null, hasDiscountOrCombo: false, photoQuality: "boa" }),
    });
    expect(lido.readStatus).toBe("LIDO");
    expect(lido.readFeeCents).toBe(1000);
    expect(lido.reentregaFeeCents).toBe(800); // a digitada é a que vale
    expect(lido.reviewReasons).toContain("TAXA_LIDA_DIFERENTE:800:1000");
    expect(lido.productsCents).toBe(3200); // 2 cookies × média R$ 16
    expect(lido.totalCents).toBe(4000);
    const prod = await prisma.wrongOrderProduct.findFirstOrThrow({ where: { incidentId: inc.id } });
    expect(prod.priceSource).toBe("IA_MEDIA");
    // não lê duas vezes
    const de_novo = await lerReenvioRapido(prisma, { incidentId: inc.id, executor: async () => { throw new Error("não deveria ler de novo"); } });
    expect(de_novo.readAt).toBeTruthy();

    // pagamento do motoboy usa a digitada
    expect((await analisarPeriodo(prisma, c.hoje, c.hoje)).motoboys.find((m) => m.nome === "Zé")!.reentregaCents).toBe(800);
    expect((await analisarErros(prisma, c.hoje, c.hoje)).totais.prejuizoCents).toBe(4000);
  });

  it("leitura que falha fica pra Administração; não derruba o registro", async () => {
    const c = await cenario();
    const inc = await registrarReenvioRapido(prisma, { userId: c.u.id, shiftId: c.shift.id, evidenceId: await c.foto("COMANDA_REENVIO"), motoboyId: c.ze.id, qtyWrong: 1, reentregaFeeCents: 800, originalOrderId: c.pedido.id });
    const r = await lerReenvioRapido(prisma, { incidentId: inc.id, executor: async () => ({ items: [] }) });
    expect(r.readStatus).toBe("FALHOU");
    expect(r.reviewReasons).toContain("LEITURA_FALHOU");
    expect(r.status).toBe("ATIVO");
  });

  it("Administração: vê como NOVO até abrir; pede ajuste (a equipe vê a mensagem); marca como conferido", async () => {
    const c = await cenario();
    const inc = await registrarReenvioRapido(prisma, { userId: c.u.id, shiftId: c.shift.id, evidenceId: await c.foto("COMANDA_REENVIO"), motoboyId: c.ze.id, qtyWrong: 3, reentregaFeeCents: 800, originalOrderId: c.pedido.id, involvedName: "Ana Souza", sector: "Pronta Entrega" });
    let op = (await operacaoDeHoje(prisma, c.hoje)) as any;
    expect(op.reenvios[0]).toMatchObject({ novo: true, conferido: false, qtdCookies: 3, quemErrou: "Ana Souza", motoboyReenvio: "Zé", motoboyOriginal: "Beto", numero: "55" });
    expect(op.pendencias.some((p: any) => p.id === "adm-conferir")).toBe(true);

    await marcarReenvioVisto(prisma, { id: inc.id });
    await expect(pedirAjusteReenvio(prisma, { userId: c.u.id, id: inc.id, message: "x" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await pedirAjusteReenvio(prisma, { userId: c.u.id, id: inc.id, message: "Faltou informar o sabor dos cookies" });
    op = await operacaoDeHoje(prisma, c.hoje);
    expect(op.reenvios[0]).toMatchObject({ novo: false, ajuste: "Faltou informar o sabor dos cookies" });
    expect(op.reenvios[0].motivos.join("|")).toContain("pediu um ajuste");

    await aprovarReenvio(prisma, { userId: c.u.id, id: inc.id });
    op = await operacaoDeHoje(prisma, c.hoje);
    expect(op.reenvios[0].conferido).toBe(true);
  });

  it("Operação de hoje mostra o fechamento de cada motoboy e o caixa", async () => {
    const c = await cenario();
    const op = (await operacaoDeHoje(prisma, c.hoje)) as any;
    expect(op.caixa).toMatchObject({ aberturaCents: 5000, fechado: false });
    const beto = op.motoboys.find((m: any) => m.nome === "Beto");
    expect(beto).toMatchObject({ fechado: false, ifoodCents: 800, ajudaCombustivelCents: 2000, totalCents: 2800 });
  });
});
