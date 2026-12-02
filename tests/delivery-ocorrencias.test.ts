import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarMotoboy } from "../lib/delivery-cadastros";
import { criarRota, registrarPedido } from "../lib/delivery-pedidos";
import { interpretarProdutos, lerProdutosComanda, type LeituraProdutos } from "../lib/comanda-produtos-ia";
import { analisarErros, analisarPeriodo } from "../lib/delivery-analises";
import {
  aprovarReenvio, aprovarTaxaExtra, cancelarReenvio, definirResponsabilidade, registrarRetorno,
  registrarReenvio, registrarTaxaExtra, resumoOcorrencias,
} from "../lib/delivery-ocorrencias";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const HOJE = new Date(Date.UTC(2026, 11, 1));
type K = "COMANDA_REENVIO" | "RETORNO" | "TAXA_EXTRA" | "CAIXA_ABERTURA" | "COMANDA";

async function foto(userId: string, kind: K = "COMANDA_REENVIO", aiRead?: LeituraProdutos | null) {
  const ev = await salvarEvidencia(prisma, { kind: kind as any, data: JPEG, uploadedById: userId });
  if (aiRead !== undefined) await prisma.evidence.update({ where: { id: ev.id }, data: { aiRead: aiRead as any, aiReadAt: new Date() } });
  return ev.id;
}

const LEITURA = (over: Partial<LeituraProdutos> = {}): LeituraProdutos => ({
  status: "LIDO",
  itens: [
    { nome: "Red Ninho", qtd: 4, unitCents: 1600, totalCents: 6400, derivado: false },
    { nome: "Tradicional", qtd: 2, unitCents: 1200, totalCents: 2400, derivado: false },
  ],
  taxaEntregaCents: 800, numeroPedido: "P55", cliente: "Carla", descontoOuCombo: false, qualidadeFoto: "boa", ...over,
});

async function cenario() {
  const u = await criarDiretor();
  const ze = await criarMotoboy(prisma, u.id, { fullName: "Zé", modality: "FIXO" });
  const shift = await abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: 0, evidenceId: await foto(u.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
  const rota = await criarRota(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id });
  return { u, ze, shift, rota };
}

const base = (c: Awaited<ReturnType<typeof cenario>>) => ({
  userId: c.u.id, shiftId: c.shift.id, origin: "IFOOD", motoboyId: c.ze.id, routeId: c.rota.id,
  errorType: "SABOR_INCORRETO", description: "Foram 2 Red Ninho no lugar de Tradicional", reentregaFeeCents: 800, comandaDeliveryFeeCents: 800,
});

describe("leitura dos produtos da comanda (IA)", () => {
  it("lê itens, quantidades e preços; deriva o unitário só quando o total divide certinho", () => {
    const r = interpretarProdutos({
      items: [
        { name: "Red Ninho", quantity: 4, unitPrice: "R$ 16,00", lineTotal: "R$ 64,00" },
        { name: "Tradicional", quantity: 3, unitPrice: null, lineTotal: "R$ 36,00" }, // 12,00 cada
        { name: "Pistache", quantity: 3, unitPrice: null, lineTotal: "R$ 50,00" }, // não divide: não inventa
      ],
      deliveryFee: "R$ 8,00", orderNumber: "P1", customerName: null, hasDiscountOrCombo: false, photoQuality: "boa",
    });
    expect(r.itens[0]).toMatchObject({ unitCents: 1600, derivado: false });
    expect(r.itens[1]).toMatchObject({ unitCents: 1200, derivado: true });
    expect(r.itens[2].unitCents).toBeNull();
    expect(r.status).toBe("PARCIAL");
    expect(r.taxaEntregaCents).toBe(800);
  });
  it("sem itens ou lixo → FALHOU; a falha da IA nunca lança erro", async () => {
    expect(interpretarProdutos({ items: [] }).status).toBe("FALHOU");
    expect(interpretarProdutos("lixo").status).toBe("FALHOU");
    const r = await lerProdutosComanda({ base64: "x", mimeType: "image/jpeg" }, async () => { throw new Error("fora do ar"); });
    expect(r.status).toBe("FALHOU");
  });
});

describe("reenvio de pedido errado", () => {
  beforeEach(resetDb);

  it("Teste 5 do documento: 2 Red Ninho × R$ 16 = R$ 32; + reentrega R$ 8 = R$ 40; só R$ 8 vão pro motoboy", async () => {
    const c = await cenario();
    const inc = await registrarReenvio(prisma, {
      ...base(c), evidenceId: await foto(c.u.id, "COMANDA_REENVIO", LEITURA()),
      products: [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1600 }],
    });
    expect(inc.productsCents).toBe(3200);
    expect(inc.totalCents).toBe(4000);
    expect(inc.reviewStatus).toBe("OK"); // tudo bate com a comanda lida
    expect(inc.products[0]).toMatchObject({ totalCents: 3200, priceSource: "IA", comandaQty: 4 });

    const r = await resumoOcorrencias(prisma, c.shift.id);
    expect(r.totalErrosCents).toBe(4000);
    expect(r.noPagamentoDosMotoboysCents).toBe(800); // os cookies NÃO entram no pagamento
  });

  it("vale pro site próprio também, e a foto é obrigatória em qualquer origem", async () => {
    const c = await cenario();
    const ok = await registrarReenvio(prisma, { ...base(c), origin: "SITE_PROPRIO", evidenceId: await foto(c.u.id, "COMANDA_REENVIO"), products: [{ name: "Caramelito", qtyAffected: 3, unitPriceCents: 1500 }] });
    expect(ok.origin).toBe("SITE_PROPRIO");
    await expect(registrarReenvio(prisma, { ...base(c), origin: "SITE_PROPRIO", evidenceId: null, products: [{ name: "X", qtyAffected: 1, unitPriceCents: 100 }] }))
      .rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
  });

  it("digitado na mão: aceita COM foto; fica pendente e marcado como manual", async () => {
    const c = await cenario();
    const inc = await registrarReenvio(prisma, { ...base(c), evidenceId: await foto(c.u.id), products: [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1600 }] });
    expect(inc.reviewStatus).toBe("PENDENTE");
    expect(inc.reviewReasons).toContain("IA_NAO_TENTADA");
    expect(inc.products[0].priceSource).toBe("MANUAL");
  });

  it("rota é obrigatória e precisa ser do motoboy do reenvio", async () => {
    const c = await cenario();
    const beto = await criarMotoboy(prisma, c.u.id, { fullName: "Beto", modality: "EXTRA" });
    const prod = [{ name: "Red Ninho", qtyAffected: 1, unitPriceCents: 1600 }];
    await expect(registrarReenvio(prisma, { ...base(c), routeId: null, evidenceId: await foto(c.u.id), products: prod })).rejects.toMatchObject({ codigo: "ROTA_OBRIGATORIA" });
    await expect(registrarReenvio(prisma, { ...base(c), motoboyId: beto.id, evidenceId: await foto(c.u.id), products: prod })).rejects.toMatchObject({ codigo: "ROTA_INVALIDA" });
  });

  it("quantidade maior que na comanda, produto que não está na comanda e preço ausente geram alertas", async () => {
    const c = await cenario();
    const inc = await registrarReenvio(prisma, {
      ...base(c), evidenceId: await foto(c.u.id, "COMANDA_REENVIO", LEITURA()),
      products: [
        { name: "Red Ninho", qtyAffected: 5, unitPriceCents: 1600 }, // comanda tem 4
        { name: "Pistache", qtyAffected: 1, unitPriceCents: 1800 }, // não está na comanda
        { name: "Triplo Chocolate", qtyAffected: 2 }, // sem preço
      ],
    });
    expect(inc.reviewStatus).toBe("PENDENTE");
    expect(inc.reviewReasons).toEqual(expect.arrayContaining([
      "QUANTIDADE_MAIOR_QUE_NA_COMANDA:Red Ninho", "PRODUTO_NAO_ENCONTRADO_NA_COMANDA:Pistache", "PRECO_NAO_INFORMADO:Triplo Chocolate",
    ]));
    // sem preço = fora da soma (não inventa), mas fica sinalizado
    expect(inc.productsCents).toBe(5 * 1600 + 1800);
  });

  it("preço corrigido pela funcionária fica CORRIGIDO; soma só o que foi afetado, não a comanda inteira", async () => {
    const c = await cenario();
    const inc = await registrarReenvio(prisma, { ...base(c), evidenceId: await foto(c.u.id, "COMANDA_REENVIO", LEITURA()), products: [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1700 }] });
    expect(inc.products[0].priceSource).toBe("CORRIGIDO");
    expect(inc.productsCents).toBe(3400);
  });

  it("valores por produto: reenviado/devolvido/perdido não passam do afetado; reentrega é obrigatória", async () => {
    const c = await cenario();
    const f = async () => foto(c.u.id);
    await expect(registrarReenvio(prisma, { ...base(c), evidenceId: await f(), products: [{ name: "X", qtyAffected: 2, qtyLost: 3, unitPriceCents: 100 }] })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(registrarReenvio(prisma, { ...base(c), evidenceId: await f(), reentregaFeeCents: null, products: [{ name: "X", qtyAffected: 1, unitPriceCents: 100 }] })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(registrarReenvio(prisma, { ...base(c), evidenceId: await f(), products: [] })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
  });

  it("liga ao pedido original lançado hoje; sinaliza duplicidade e original não localizado", async () => {
    const c = await cenario();
    const bairro = await prisma.neighborhood.create({ data: { name: "Calhau", aliases: [], internalFeeCents: 800, updatedById: c.u.id } });
    const orig = await registrarPedido(prisma, { userId: c.u.id, shiftId: c.shift.id, motoboyId: c.ze.id, source: "IFOOD", evidenceId: await foto(c.u.id, "COMANDA"), orderNumber: "P55", neighborhoodId: bairro.id, ifoodFeeCents: 1000 });
    const prod = [{ name: "Red Ninho", qtyAffected: 1, unitPriceCents: 1600 }];
    const a = await registrarReenvio(prisma, { ...base(c), originalOrderNumber: "P55", evidenceId: await foto(c.u.id), products: prod });
    expect(a.originalOrderId).toBe(orig.id);
    const b = await registrarReenvio(prisma, { ...base(c), originalOrderNumber: "P55", evidenceId: await foto(c.u.id), products: prod });
    expect(b.reviewReasons).toContain("POSSIVEL_DUPLICIDADE");
    const d = await registrarReenvio(prisma, { ...base(c), originalOrderNumber: "ZZZ", evidenceId: await foto(c.u.id), products: prod });
    expect(d.reviewReasons).toContain("PEDIDO_ORIGINAL_NAO_LOCALIZADO");
  });

  it("não apaga: cancela com motivo e sai dos totais; Administração aprova e define responsabilidade", async () => {
    const c = await cenario();
    const inc = await registrarReenvio(prisma, { ...base(c), evidenceId: await foto(c.u.id), involvedName: "Maria (embalagem)", products: [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1600 }] });
    expect(inc.responsibility).toBe("EM_APURACAO"); // citar alguém não é culpa confirmada
    await aprovarReenvio(prisma, { userId: c.u.id, id: inc.id, note: "Conferi a foto" });
    await definirResponsabilidade(prisma, { userId: c.u.id, id: inc.id, status: "DESCARTADA" });
    await expect(cancelarReenvio(prisma, { userId: c.u.id, id: inc.id, reason: "x" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await cancelarReenvio(prisma, { userId: c.u.id, id: inc.id, reason: "Lançado em duplicidade" });
    expect(await prisma.wrongOrderIncident.count()).toBe(1); // continua guardado
    expect((await resumoOcorrencias(prisma, c.shift.id)).totalErrosCents).toBe(0);
  });

  it("foto de outro usuário, de outro tipo ou já usada é recusada", async () => {
    const c = await cenario();
    const outro = await criarDiretor();
    const prod = [{ name: "X", qtyAffected: 1, unitPriceCents: 100 }];
    await expect(registrarReenvio(prisma, { ...base(c), evidenceId: await foto(outro.id), products: prod })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    await expect(registrarReenvio(prisma, { ...base(c), evidenceId: await foto(c.u.id, "COMANDA"), products: prod })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    const f = await foto(c.u.id);
    await registrarReenvio(prisma, { ...base(c), evidenceId: f, products: prod });
    await expect(registrarReenvio(prisma, { ...base(c), evidenceId: f, products: prod })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
  });
});

describe("retorno de motoboy e taxa extra", () => {
  beforeEach(resetDb);

  it("retorno exige motivo, valor e foto; não soma duas vezes quando já está na ocorrência", async () => {
    const c = await cenario();
    const prod = [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1600 }];
    const comRetorno = await registrarReenvio(prisma, { ...base(c), returnFeeCents: 600, evidenceId: await foto(c.u.id), products: prod });
    const semRetorno = await registrarReenvio(prisma, { ...base(c), originalOrderNumber: "Q1", evidenceId: await foto(c.u.id), products: prod });

    const ret = { userId: c.u.id, shiftId: c.shift.id, motoboyId: c.ze.id, reason: "BUSCAR_PEDIDO_ERRADO", description: "Buscou o pedido errado", amountCents: 600 };
    await expect(registrarRetorno(prisma, { ...ret, evidenceId: null })).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    await expect(registrarRetorno(prisma, { ...ret, amountCents: 0, evidenceId: await foto(c.u.id, "RETORNO") })).rejects.toMatchObject({ codigo: "VALOR_INVALIDO" });
    // já foi lançado dentro da ocorrência → bloqueia pra não duplicar
    await expect(registrarRetorno(prisma, { ...ret, incidentId: comRetorno.id, evidenceId: await foto(c.u.id, "RETORNO") })).rejects.toMatchObject({ codigo: "RETORNO_JA_NA_OCORRENCIA" });
    // sem retorno na ocorrência → vincula; segundo vínculo é bloqueado
    await registrarRetorno(prisma, { ...ret, incidentId: semRetorno.id, evidenceId: await foto(c.u.id, "RETORNO") });
    await expect(registrarRetorno(prisma, { ...ret, incidentId: semRetorno.id, evidenceId: await foto(c.u.id, "RETORNO") })).rejects.toMatchObject({ codigo: "RETORNO_DUPLICADO" });
  });

  it("taxa extra: justificativa e comprovante obrigatórios; valor diferente do pedido vai pra conferência", async () => {
    const c = await cenario();
    const t = { userId: c.u.id, shiftId: c.shift.id, motoboyId: c.ze.id, reason: "ESPERA_ADICIONAL", description: "Esperou 20 min o cliente", requestedCents: 1000, registeredCents: 1000 };
    await expect(registrarTaxaExtra(prisma, { ...t, description: "ok", evidenceId: await foto(c.u.id, "TAXA_EXTRA") })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(registrarTaxaExtra(prisma, { ...t, evidenceId: null })).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    const igual = await registrarTaxaExtra(prisma, { ...t, evidenceId: await foto(c.u.id, "TAXA_EXTRA") });
    expect(igual.reviewStatus).toBe("OK");
    const dif = await registrarTaxaExtra(prisma, { ...t, registeredCents: 1500, evidenceId: await foto(c.u.id, "TAXA_EXTRA") });
    expect(dif.reviewStatus).toBe("PENDENTE");
    expect(dif.reviewReasons).toEqual(expect.arrayContaining(["VALOR_DIFERENTE_DO_SOLICITADO", "VALOR_REGISTRADO_MAIOR_QUE_PEDIDO"]));
    await aprovarTaxaExtra(prisma, { userId: c.u.id, id: dif.id });
  });

  it("totais separados e sem contar duas vezes (reentrega R$ 8 + retorno R$ 6 + taxa extra R$ 10 = R$ 24 pros motoboys)", async () => {
    const c = await cenario();
    await registrarReenvio(prisma, { ...base(c), returnFeeCents: 600, otherExpenseCents: 200, otherExpenseNote: "Embalagem nova", evidenceId: await foto(c.u.id), products: [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1600 }] });
    await registrarTaxaExtra(prisma, { userId: c.u.id, shiftId: c.shift.id, motoboyId: c.ze.id, reason: "ESPERA_ADICIONAL", description: "Esperou 20 min", requestedCents: 1000, registeredCents: 1000, evidenceId: await foto(c.u.id, "TAXA_EXTRA") });
    const r = await resumoOcorrencias(prisma, c.shift.id);
    expect(r).toMatchObject({ produtosCents: 3200, reentregaCents: 800, retornoCents: 600, outrasDespesasCents: 200, totalErrosCents: 3200 + 800 + 600 + 200, taxasExtrasCents: 1000, noPagamentoDosMotoboysCents: 800 + 600 + 1000 });
  });
});

describe("análise de erros e prejuízo", () => {
  beforeEach(resetDb);

  it("taxa vai pro motoboy do REENVIO (mesmo que a nota seja de outro); prejuízo = cookies + taxas", async () => {
    const c = await cenario(); // Zé faz o reenvio
    const beto = await criarMotoboy(prisma, c.u.id, { fullName: "Beto", modality: "EXTRA" }); // levou o pedido errado
    const inc = await registrarReenvio(prisma, {
      ...base(c), originalMotoboyId: beto.id, evidenceId: await foto(c.u.id, "COMANDA_REENVIO", LEITURA()),
      products: [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1600 }], sector: "Pronta Entrega",
    });
    expect(inc.originalMotoboyId).toBe(beto.id);

    const a = await analisarPeriodo(prisma, HOJE, HOJE);
    expect(a.motoboys.find((m) => m.nome === "Zé")?.reentregaCents).toBe(800);
    expect(a.motoboys.find((m) => m.nome === "Beto")).toBeUndefined(); // quem levou errado não recebe a taxa

    const e = await analisarErros(prisma, HOJE, HOJE);
    expect(e.totais).toMatchObject({ qtd: 1, produtosCents: 3200, reentregaCents: 800, prejuizoCents: 4000 });
    expect(e.taxasPorMotoboy).toEqual([{ nome: "Zé", qtd: 1, taxaCents: 800 }]);
    expect(e.porTipo[0]).toMatchObject({ chave: "SABOR_INCORRETO", qtd: 1, prejuizoCents: 4000 });
    expect(e.porSetor[0].chave).toBe("Pronta Entrega");
    expect(e.lista[0]).toMatchObject({ motoboyReenvio: "Zé", motoboyOriginal: "Beto", prejuizoCents: 4000 });
    expect(e.insights.join(" ")).toContain("R$");
  });

  it("ocorrência cancelada não entra na conta", async () => {
    const c = await cenario();
    const inc = await registrarReenvio(prisma, { ...base(c), evidenceId: await foto(c.u.id, "COMANDA_REENVIO", LEITURA()), products: [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1600 }] });
    await cancelarReenvio(prisma, { userId: c.u.id, id: inc.id, reason: "Lançado em duplicidade" });
    const e = await analisarErros(prisma, HOJE, HOJE);
    expect(e.totais.prejuizoCents).toBe(0);
    expect(e.lista).toHaveLength(0);
  });
});
