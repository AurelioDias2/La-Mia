import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { registrarPedido } from "../lib/delivery-pedidos";
import { relatorioMotoboy, relatorioTodosMotoboys } from "../lib/delivery-relatorio-motoboy";
import { docRelatorioMotoboy, docRelatorioTodosMotoboys } from "../lib/exportacao-relatorios";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const D1 = new Date(Date.UTC(2026, 11, 1));
const D2 = new Date(Date.UTC(2026, 11, 2));
const foto = async (u: string, kind: any = "COMANDA") => (await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: u })).id;

describe("relatório de todos os motoboys de uma vez", () => {
  beforeEach(resetDb);

  async function cenario() {
    const u = await criarDiretor();
    const barata = await criarMotoboy(prisma, u.id, { fullName: "Barata", modality: "FIXO" });
    const ribeiro = await criarMotoboy(prisma, u.id, { fullName: "Ribeiro", modality: "FIXO" });
    const parado = await criarMotoboy(prisma, u.id, { fullName: "Parado", modality: "EXTRA" });
    const farol = await criarBairro(prisma, u.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
    const abrir = async (d: Date) => abrirExpediente(prisma, { userId: u.id, businessDate: d, openingCashCents: 0, evidenceId: await foto(u.id, "CAIXA_ABERTURA"), motoboyIds: [barata.id, ribeiro.id, parado.id] });
    const s1 = await abrir(D1);
    const s2 = await abrir(D2);
    const ped = async (s: { id: string }, moto: string, n: string) =>
      registrarPedido(prisma, { userId: u.id, shiftId: s.id, motoboyId: moto, source: "IFOOD", evidenceId: await foto(u.id), orderNumber: n, neighborhoodId: farol.id, ifoodFeeCents: 1000 } as any);
    // Barata: 2 entregas no dia 1 e 1 no dia 2. Ribeiro: 1 entrega só no dia 2. Parado: nada.
    await ped(s1, barata.id, "A");
    await ped(s1, barata.id, "B");
    await ped(s2, barata.id, "C");
    await ped(s2, ribeiro.id, "D");
    return { barata, ribeiro, parado };
  }

  it("traz cada motoboy com atividade, separado, e o total geral bate com a soma; quem não fez nada fica de fora", async () => {
    const { barata, ribeiro } = await cenario();
    const t = await relatorioTodosMotoboys(prisma, { de: D1, ate: D2, comPagamentos: false });

    expect(t.relatorios.map((r) => r.motoboy.nome)).toEqual(["Barata", "Ribeiro"]); // ordem alfabética, "Parado" não aparece
    const rb = t.relatorios[0], rr = t.relatorios[1];
    expect(rb.totais.entregas).toBe(3);
    expect(rr.totais.entregas).toBe(1);
    expect(rb.dias).toHaveLength(2);
    expect(rr.dias).toHaveLength(1);

    // cada relatório é idêntico ao relatório individual do mesmo motoboy
    const soB = await relatorioMotoboy(prisma, { motoboyId: barata.id, de: D1, ate: D2, comPagamentos: false });
    const soR = await relatorioMotoboy(prisma, { motoboyId: ribeiro.id, de: D1, ate: D2, comPagamentos: false });
    expect(rb.totais).toEqual(soB.totais);
    expect(rr.totais).toEqual(soR.totais);

    expect(t.totais.totalCents).toBe(soB.totais.totalCents + soR.totais.totalCents);
    expect(t.totais.entregas).toBe(4);
    expect(t.totais.pagoCents).toBeNull(); // sem permissão de pagamentos
    expect(ribeiro.id).not.toBe(barata.id);
  });

  it("período de um dia só enxerga aquele dia", async () => {
    await cenario();
    const t = await relatorioTodosMotoboys(prisma, { de: D1, ate: D1, comPagamentos: false });
    expect(t.relatorios.map((r) => r.motoboy.nome)).toEqual(["Barata"]);
    expect(t.relatorios[0].totais.entregas).toBe(2);
  });

  it("o documento (PDF/WhatsApp/Excel) tem o resumo geral e a seção de cada motoboy separada", async () => {
    await cenario();
    const t = await relatorioTodosMotoboys(prisma, { de: D1, ate: D2, comPagamentos: false });
    const doc = docRelatorioTodosMotoboys(t);
    expect(doc.titulo).toBe("Relatório de todos os motoboys");
    expect(doc.nomeArquivo).toBe("relatorio-todos-motoboys-2026-12-01-a-2026-12-02");
    const titulos = doc.secoes.map((s) => s.titulo ?? "");
    expect(titulos[0]).toBe("Quanto cada motoboy fez no período");
    expect(titulos[1]).toBe("Lado a lado");
    expect(titulos.some((x) => x.startsWith("Barata — "))).toBe(true);
    expect(titulos.some((x) => x.startsWith("Ribeiro — "))).toBe(true);
    expect(titulos.some((x) => x.startsWith("Parado — "))).toBe(false);
    const tabela = doc.secoes[1] as Extract<(typeof doc.secoes)[number], { tipo: "tabela" }>;
    expect(tabela.linhas.map((l) => l[0])).toEqual(["Barata", "Ribeiro", "TOTAL GERAL"]);
    // o resumo individual de cada um continua igual ao documento do motoboy sozinho
    const individual = docRelatorioMotoboy(t.relatorios[0]);
    expect(doc.secoes.filter((s) => (s.titulo ?? "").startsWith("Barata — ")).length).toBe(individual.secoes.length);
  });

  it("sem nenhuma atividade no período devolve um documento explicando", async () => {
    await cenario();
    const t = await relatorioTodosMotoboys(prisma, { de: new Date(Date.UTC(2026, 10, 1)), ate: new Date(Date.UTC(2026, 10, 2)), comPagamentos: false });
    expect(t.relatorios).toHaveLength(0);
    const doc = docRelatorioTodosMotoboys(t);
    expect(doc.secoes[0]).toMatchObject({ tipo: "texto" });
  });
});
