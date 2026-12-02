import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy, editarBairro } from "../lib/delivery-cadastros";
import { interpretarResposta, lerComanda, type LeituraComanda } from "../lib/comanda-ia";
import { rotuloMotivo } from "../lib/comanda-campos";
import { valoresParaAnalisar } from "../lib/delivery-fechamento";
import { aprovarPedido, cancelarPedido, criarRota, registrarPedido, registrarRetornoRota } from "../lib/delivery-pedidos";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const HOJE = new Date(Date.UTC(2026, 11, 1));

const LEITURA_OK = (over: Partial<LeituraComanda["campos"]> = {}): LeituraComanda => ({
  status: "LIDO",
  campos: { orderNumber: "A123", customerName: "Maria Souza", address: "Rua das Flores, 10", neighborhood: "Ponta do Farol", ifoodFeeCents: 1000, dateTime: "01/12 12:30", ...over },
  naoLidos: [], qualidadeFoto: "boa",
});

async function foto(userId: string, aiRead?: LeituraComanda | null, kind: "COMANDA" | "CAIXA_ABERTURA" = "COMANDA") {
  const ev = await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: userId });
  if (aiRead !== undefined) await prisma.evidence.update({ where: { id: ev.id }, data: { aiRead: aiRead as any, aiReadAt: new Date() } });
  return ev.id;
}

async function cenario() {
  const u = await criarDiretor();
  const zeId = (await criarMotoboy(prisma, u.id, { fullName: "Zé", modality: "FIXO" })).id;
  const farol = await criarBairro(prisma, u.id, { name: "Ponta do Farol", aliases: ["P. do Farol"], internalFeeCents: 800 });
  const calhau = await criarBairro(prisma, u.id, { name: "Calhau", aliases: [], internalFeeCents: 1000 });
  const shift = await abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: 0, evidenceId: await foto(u.id, undefined, "CAIXA_ABERTURA"), motoboyIds: [zeId] });
  return { u, zeId, farol, calhau, shift };
}

describe("leitura da comanda (IA)", () => {
  it("lê tudo → LIDO; a taxa do iFood vira centavos", () => {
    const r = interpretarResposta({ orderNumber: "A1", customerName: "Ana", address: "Rua X", neighborhood: "Calhau", ifoodFee: "R$ 10,00", dateTime: "01/12", photoQuality: "boa" });
    expect(r.status).toBe("LIDO");
    expect(r.campos.ifoodFeeCents).toBe(1000);
  });
  it("campos nulos ou vazios → PARCIAL e diz exatamente quais não leu (sem inventar)", () => {
    const r = interpretarResposta({ orderNumber: "A1", customerName: null, address: "  ", neighborhood: "Calhau", ifoodFee: "ilegível", dateTime: null, photoQuality: "ruim" });
    expect(r.status).toBe("PARCIAL");
    expect(r.naoLidos.sort()).toEqual(["address", "customerName", "dateTime", "ifoodFee"]);
    expect(r.qualidadeFoto).toBe("ruim");
  });
  it("nada legível ou resposta estranha → FALHOU", () => {
    expect(interpretarResposta({}).status).toBe("FALHOU");
    expect(interpretarResposta("lixo").status).toBe("FALHOU");
    expect(interpretarResposta(null).status).toBe("FALHOU");
  });
  it("a falha da IA nunca lança erro (a tela segue pro modo manual)", async () => {
    const r = await lerComanda({ base64: "x", mimeType: "image/jpeg" }, async () => { throw new Error("API fora do ar"); });
    expect(r.status).toBe("FALHOU");
    const ok = await lerComanda({ base64: "x", mimeType: "image/jpeg" }, async () => ({ orderNumber: "9", customerName: "A", address: "B", neighborhood: "C", ifoodFee: "8,00", dateTime: "d", photoQuality: "boa" }));
    expect(ok.status).toBe("LIDO");
  });
  it("sem chave configurada devolve FALHOU em vez de quebrar", async () => {
    const antes = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      expect((await lerComanda({ base64: "x", mimeType: "image/jpeg" })).status).toBe("FALHOU");
    } finally {
      if (antes) process.env.ANTHROPIC_API_KEY = antes;
    }
  });
});

describe("pedidos iFood", () => {
  beforeEach(resetDb);

  it("Teste 1: taxa iFood R$ 10 guardada, taxa interna R$ 8 da tabela; tudo lido e conferido → sem pendência", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const p = await registrarPedido(prisma, {
      userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK()),
      orderNumber: "A123", customerName: "Maria Souza", address: "Rua das Flores, 10", dateTime: "01/12 12:30",
      neighborhoodId: farol.id, ifoodFeeCents: 1000,
    });
    expect(p.ifoodFeeCents).toBe(1000);
    expect(p.internalFeeCents).toBe(800);
    expect(p.reviewStatus).toBe("OK");
    expect(p.fieldOrigin).toMatchObject({ orderNumber: "IA", customerName: "IA", neighborhood: "IA", ifoodFee: "MANUAL" }); // taxa do iFood é sempre digitada (a foto comprova)
  });

  it("Teste 2: IA falhou → registro manual com foto, marcado pendente de revisão", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const falha: LeituraComanda = { status: "FALHOU", campos: { orderNumber: null, customerName: null, address: null, neighborhood: null, ifoodFeeCents: null, dateTime: null }, naoLidos: ["orderNumber", "customerName", "address", "neighborhood", "ifoodFee", "dateTime"], qualidadeFoto: null };
    const p = await registrarPedido(prisma, {
      userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, falha),
      orderNumber: "B9", customerName: "João", neighborhoodId: farol.id, ifoodFeeCents: 1000,
    });
    expect(p.reviewStatus).toBe("PENDENTE");
    expect(p.reviewReasons).toContain("IA_FALHOU");
    expect(p.fieldOrigin).toMatchObject({ orderNumber: "MANUAL", customerName: "MANUAL" });
    expect(await prisma.evidence.count({ where: { id: p.evidenceId } })).toBe(1); // foto continua guardada
  });

  it("IA não tentada (ex: sem internet na leitura) também fica pendente", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const p = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id), orderNumber: "C1", neighborhoodId: farol.id, ifoodFeeCents: 1000 });
    expect(p.reviewReasons).toContain("IA_NAO_TENTADA");
  });

  it("Teste 3: sem foto não registra", async () => {
    const { u, zeId, farol, shift } = await cenario();
    await expect(
      registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: null, orderNumber: "X", neighborhoodId: farol.id })
    ).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    expect(await prisma.deliveryOrder.count()).toBe(0);
  });

  it("foto: de outro usuário, de outro tipo ou já usada → recusa", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const outro = await criarDiretor();
    const base = { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD" as const, neighborhoodId: farol.id };
    await expect(registrarPedido(prisma, { ...base, evidenceId: await foto(outro.id), orderNumber: "1" })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    await expect(registrarPedido(prisma, { ...base, evidenceId: await foto(u.id, undefined, "CAIXA_ABERTURA"), orderNumber: "2" })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    const f = await foto(u.id, LEITURA_OK());
    await registrarPedido(prisma, { ...base, evidenceId: f, orderNumber: "3" });
    await expect(registrarPedido(prisma, { ...base, evidenceId: f, orderNumber: "4" })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
  });

  it("campo corrigido pela funcionária fica marcado como CORRIGIDO", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const p = await registrarPedido(prisma, {
      userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK()),
      orderNumber: "A123", customerName: "Maria de Souza", neighborhoodId: farol.id, ifoodFeeCents: 1000,
    });
    expect(p.fieldOrigin).toMatchObject({ orderNumber: "IA", customerName: "CORRIGIDO" });
  });

  it("campo que a IA não leu não gera pendência (a pessoa digita nome e bairro); o digitado fica como MANUAL", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const parcial = LEITURA_OK({ customerName: null });
    parcial.status = "PARCIAL";
    parcial.naoLidos = ["customerName"];
    const p = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, parcial), orderNumber: "A123", customerName: "Maria", neighborhoodId: farol.id, ifoodFeeCents: 1000 });
    expect(p.reviewReasons.some((r) => r.startsWith("CAMPO_NAO_LIDO"))).toBe(false);
    expect(p.fieldOrigin).toMatchObject({ customerName: "MANUAL" });
  });

  it("bairro lido na foto ≠ bairro informado → BAIRRO_DIVERGENTE (taxa errada em potencial)", async () => {
    const { u, zeId, calhau, shift } = await cenario(); // IA leu "Ponta do Farol", funcionária escolheu Calhau
    const p = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK()), orderNumber: "A123", neighborhoodId: calhau.id, ifoodFeeCents: 1000 });
    expect(p.reviewReasons).toContain("BAIRRO_DIVERGENTE");
    expect(p.internalFeeCents).toBe(1000); // taxa do bairro que ela escolheu; a Administração decide
  });

  it("bairro fora da tabela: exige o valor do bairro (e a foto); registra como taxa provisória a avaliar", async () => {
    const { u, zeId, shift } = await cenario();
    const base = { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD" as const, neighborhoodRaw: "Bairro Novo", ifoodFeeCents: 1200 };
    await expect(registrarPedido(prisma, { ...base, evidenceId: await foto(u.id), orderNumber: "N0" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(registrarPedido(prisma, { ...base, evidenceId: null, orderNumber: "N0", typedFeeCents: 900 })).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    const a = await registrarPedido(prisma, { ...base, evidenceId: await foto(u.id), orderNumber: "N1", typedFeeCents: 900 });
    expect(a).toMatchObject({ neighborhoodId: null, neighborhoodRaw: "Bairro Novo", internalFeeCents: 900, feeProvisional: true, ifoodFeeCents: 1200 });
    expect(a.reviewReasons).toEqual(expect.arrayContaining(["BAIRRO_NAO_CADASTRADO", "TAXA_PROVISORIA"]));
    expect(a.reviewStatus).toBe("PENDENTE");
  });

  it("mudar a taxa do bairro depois NÃO recalcula entregas antigas", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const p = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK()), orderNumber: "A123", neighborhoodId: farol.id, ifoodFeeCents: 1000 });
    await editarBairro(prisma, u.id, farol.id, { internalFeeCents: 1500 });
    expect((await prisma.deliveryOrder.findUnique({ where: { id: p.id } }))!.internalFeeCents).toBe(800);
  });
});

describe("duplicidade (Teste 8) e cancelamento", () => {
  beforeEach(resetDb);

  it("o mesmo pedido não entra duas vezes; cancelar libera o número pra relançar certo", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const base = { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD" as const, orderNumber: "DUP1", neighborhoodId: farol.id, ifoodFeeCents: 1000 };
    const p1 = await registrarPedido(prisma, { ...base, evidenceId: await foto(u.id) });
    await expect(registrarPedido(prisma, { ...base, evidenceId: await foto(u.id) })).rejects.toMatchObject({ codigo: "PEDIDO_DUPLICADO" });

    await expect(cancelarPedido(prisma, { userId: u.id, orderId: p1.id, reason: "x" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await cancelarPedido(prisma, { userId: u.id, orderId: p1.id, reason: "Lançado no motoboy errado" });
    expect((await prisma.deliveryOrder.findUnique({ where: { id: p1.id } }))!.status).toBe("CANCELADO"); // continua guardado
    await registrarPedido(prisma, { ...base, evidenceId: await foto(u.id) });
  });

  it("a trava do banco segura dois lançamentos simultâneos do mesmo pedido", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const f1 = await foto(u.id);
    const f2 = await foto(u.id);
    const base = { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD" as const, orderNumber: "RACE", neighborhoodId: farol.id, ifoodFeeCents: 1000 };
    const r = await Promise.allSettled([
      prisma.$transaction((tx) => registrarPedido(tx, { ...base, evidenceId: f1 })),
      prisma.$transaction((tx) => registrarPedido(tx, { ...base, evidenceId: f2 })),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.deliveryOrder.count({ where: { orderNumber: "RACE", status: "ATIVO" } })).toBe(1);
  });
});

describe("rotas (Teste 4) e entrega manual", () => {
  beforeEach(resetDb);

  it("rota com 3 pedidos: R$ 8 + R$ 10 + R$ 8 = R$ 26", async () => {
    const { u, zeId, farol, calhau, shift } = await cenario();
    const rota = await criarRota(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId });
    const novo = async (n: string, b: string) =>
      registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, routeId: rota.id, source: "IFOOD", evidenceId: await foto(u.id), orderNumber: n, neighborhoodId: b, ifoodFeeCents: 1000 });
    await novo("R1", farol.id);
    await novo("R2", calhau.id);
    await novo("R3", farol.id);
    const total = (await prisma.deliveryOrder.findMany({ where: { routeId: rota.id, status: "ATIVO" } })).reduce((a, o) => a + (o.internalFeeCents ?? 0), 0);
    expect(total).toBe(2600);

    await registrarRetornoRota(prisma, { userId: u.id, routeId: rota.id });
    await expect(registrarRetornoRota(prisma, { userId: u.id, routeId: rota.id })).rejects.toMatchObject({ codigo: "ROTA_JA_RETORNOU" });
    expect(await prisma.deliveryOrder.count({ where: { routeId: rota.id } })).toBe(3); // retorno não gera cobrança
  });

  it("pedido não entra na rota de outro motoboy", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const beto = await criarMotoboy(prisma, u.id, { fullName: "Beto", modality: "EXTRA" });
    const rota = await criarRota(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId });
    await expect(
      registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: beto.id, routeId: rota.id, source: "IFOOD", evidenceId: await foto(u.id), orderNumber: "Z", neighborhoodId: farol.id })
    ).rejects.toMatchObject({ codigo: "ROTA_INVALIDA" });
  });

  it("motoboy que recebe entrega sem estar no expediente é incluído e sinalizado", async () => {
    const { u, farol, shift } = await cenario();
    const beto = await criarMotoboy(prisma, u.id, { fullName: "Beto", modality: "EXTRA" });
    await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: beto.id, source: "IFOOD", evidenceId: await foto(u.id), orderNumber: "L1", neighborhoodId: farol.id, ifoodFeeCents: 1000 });
    const v = await prisma.deliveryShiftMotoboy.findUnique({ where: { shiftId_motoboyId: { shiftId: shift.id, motoboyId: beto.id } } });
    expect(v?.addedLate).toBe(true);
  });

  it("entrega manual exige motivo e valor; pode ser marcada como já contabilizada no site próprio", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const base = { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "MANUAL" as const, neighborhoodId: farol.id };
    await expect(registrarPedido(prisma, { ...base, evidenceId: await foto(u.id), typedFeeCents: 800 })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(registrarPedido(prisma, { ...base, evidenceId: await foto(u.id), manualReason: "Cliente ligou no balcão" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    const p = await registrarPedido(prisma, { ...base, evidenceId: await foto(u.id), manualReason: "Cliente ligou no balcão", typedFeeCents: 800, alreadyInOwnSite: true });
    expect(p).toMatchObject({ internalFeeCents: 800, alreadyInOwnSite: true });
    const dif = await registrarPedido(prisma, { ...base, evidenceId: await foto(u.id), manualReason: "Cliente ligou no balcão", typedFeeCents: 1200 });
    expect(dif.reviewReasons).toContain("TAXA_DIFERENTE_DA_TABELA");
  });
});

describe("conferência da Administração", () => {
  beforeEach(resetDb);
  it("aprova só o que está pendente", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const pend = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id), orderNumber: "P1", neighborhoodId: farol.id, ifoodFeeCents: 1000 }); // IA_NAO_TENTADA
    expect(pend.reviewStatus).toBe("PENDENTE");
    const ap = await aprovarPedido(prisma, { userId: u.id, orderId: pend.id, note: "Conferi a foto" });
    expect(ap.reviewStatus).toBe("APROVADO");
    await expect(aprovarPedido(prisma, { userId: u.id, orderId: pend.id })).rejects.toMatchObject({ codigo: "SEM_PENDENCIA" });
    expect(ap.reviewReasons.length).toBeGreaterThan(0); // o motivo original continua visível
  });
});

describe("leitura por IA desligada (tudo manual, a foto é a prova)", () => {
  beforeEach(resetDb);

  it("com a IA desligada, pedido digitado na mão com foto NÃO fica pendente só por isso", async () => {
    const antes = process.env.LEITURA_IA_ATIVA;
    process.env.LEITURA_IA_ATIVA = "false";
    try {
      const { u, zeId, farol, shift } = await cenario();
      const p = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id), orderNumber: "Z1", customerName: "Ana", neighborhoodId: farol.id, ifoodFeeCents: 1000 });
      expect(p.reviewStatus).toBe("OK");
      expect(p.reviewReasons).toEqual([]);
      expect(p.fieldOrigin).toMatchObject({ orderNumber: "MANUAL", customerName: "MANUAL", ifoodFee: "MANUAL" });
      // mesmo desligada, as outras regras continuam: bairro fora da tabela pede conferência
      const fora = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id), orderNumber: "Z2", neighborhoodRaw: "Bairro Novo", ifoodFeeCents: 1000, typedFeeCents: 900 });
      expect(fora.reviewReasons).toEqual(expect.arrayContaining(["BAIRRO_NAO_CADASTRADO", "TAXA_PROVISORIA"]));
      expect(fora.reviewReasons).not.toContain("IA_NAO_TENTADA");
    } finally {
      process.env.LEITURA_IA_ATIVA = antes;
    }
  });
});

describe("valor da entrega: o digitado vale, a tabela confere, o valor do iFood na foto só fica guardado", () => {
  beforeEach(resetDb);

  it("valor do iFood na foto diferente NÃO gera divergência (a loja paga a taxa do iFood, então o valor dele é menor)", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const p = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK({ ifoodFeeCents: 600 })), orderNumber: "D1", customerName: "Maria Souza", neighborhoodId: farol.id });
    expect(p.ifoodFeeCents).toBe(600); // guardado como informação
    expect(p.internalFeeCents).toBe(800); // sem digitar: vale a tabela
    expect(p.reviewReasons.some((r) => r.startsWith("VALOR_DIVERGENTE"))).toBe(false);
    expect(p.reviewStatus).toBe("OK");
  });

  it("atendente digita o valor: ele é o que vale; igual à tabela não pede análise", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const p = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK()), orderNumber: "D2", customerName: "Maria Souza", neighborhoodId: farol.id, typedFeeCents: 800 });
    expect(p.internalFeeCents).toBe(800);
    expect(p.reviewReasons).not.toContain("TAXA_DIFERENTE_DA_TABELA");
  });

  it("valor digitado diferente da tabela vale, mas vai pra análise ao fechar o caixa; bairro fora da tabela também", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const dif = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK()), orderNumber: "D3", customerName: "Maria Souza", neighborhoodId: farol.id, typedFeeCents: 1000 });
    expect(dif.internalFeeCents).toBe(1000); // o digitado é o que vale
    expect(dif.reviewReasons).toContain("TAXA_DIFERENTE_DA_TABELA");
    expect(dif.reviewStatus).toBe("PENDENTE");
    const fora = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK()), orderNumber: "D4", customerName: "Maria Souza", neighborhoodRaw: "Bairro Novo", typedFeeCents: 900 });
    expect(fora.reviewReasons).toEqual(expect.arrayContaining(["BAIRRO_NAO_CADASTRADO", "TAXA_PROVISORIA"]));
    const lista = await valoresParaAnalisar(prisma, shift.id);
    expect(lista.map((v) => v.numero).sort()).toEqual(["D3", "D4"]);
    expect(lista.find((v) => v.numero === "D3")).toMatchObject({ pagoCents: 1000, tabelaCents: 800, motivo: "Valor diferente da tabela" });
    expect(lista.find((v) => v.numero === "D4")).toMatchObject({ tabelaCents: null, motivo: "Bairro fora da tabela" });
  });
});

describe("pedido iFood simples: nome, foto e bairro (a IA completa o resto)", () => {
  beforeEach(resetDb);

  it("sem número, endereço e valor digitados: pega da leitura da foto; nada fica pendente", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const p = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK({ orderNumber: "7001", address: "Rua das Flores, 10", ifoodFeeCents: 900 })), customerName: "Maria", neighborhoodId: farol.id });
    expect(p).toMatchObject({ orderNumber: "7001", address: "Rua das Flores, 10", ifoodFeeCents: 900, internalFeeCents: 800 });
    expect(p.reviewStatus).toBe("OK");
    expect(p.fieldOrigin).toMatchObject({ orderNumber: "IA", address: "IA", customerName: "CORRIGIDO" }); // a IA leu "Maria Souza", ela digitou "Maria"
  });

  it("IA não leu nada: registra mesmo assim (só nome, foto e bairro), sem pendência por falta de número ou valor", async () => {
    const { u, zeId, farol, shift } = await cenario();
    const vazia = LEITURA_OK({ orderNumber: null, address: null, ifoodFeeCents: null, customerName: null });
    const p = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, vazia), customerName: "Maria", neighborhoodId: farol.id });
    expect(p.orderNumber).toBeNull();
    expect(p.ifoodFeeCents).toBeNull();
    expect(p.reviewReasons.some((r) => r.startsWith("SEM_NUMERO") || r.startsWith("TAXA_IFOOD"))).toBe(false);
  });

  it("número lido pela IA igual a um já lançado: não trava, registra sem número e avisa possível duplicidade", async () => {
    const { u, zeId, farol, shift } = await cenario();
    await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK({ orderNumber: "8001" })), customerName: "Ana", neighborhoodId: farol.id });
    const dup = await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK({ orderNumber: "8001" })), customerName: "Bia", neighborhoodId: farol.id });
    expect(dup.orderNumber).toBeNull();
    expect(dup.reviewStatus).toBe("PENDENTE");
    expect(dup.reviewReasons).toContain("POSSIVEL_DUPLICIDADE:8001");
    expect(rotuloMotivo("POSSIVEL_DUPLICIDADE:8001")).toContain("8001");
    // número DIGITADO repetido continua sendo barrado
    await expect(registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: zeId, source: "IFOOD", evidenceId: await foto(u.id, LEITURA_OK({ orderNumber: "8001" })), orderNumber: "8001", customerName: "Cris", neighborhoodId: farol.id })).rejects.toMatchObject({ codigo: "PEDIDO_DUPLICADO" });
  });
});
