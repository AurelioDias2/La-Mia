import { beforeEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { criarRota, registrarPedido } from "../lib/delivery-pedidos";
import { fecharMotoboy, resumoGeral } from "../lib/delivery-fechamento";
import { relatorioMotoboy } from "../lib/delivery-relatorio-motoboy";
import { analisarErros, analisarPeriodo } from "../lib/delivery-analises";
import { resumoPagamentos, periodoDoCiclo } from "../lib/delivery-pagamentos";
import sharp from "sharp";
import { paraExcel, paraPdf, paraTexto, type Documento } from "../lib/exportacao";
import { idsDeFotos, limitarFotos, prepararFotos } from "../lib/exportacao-fotos";
import { docAnalisePeriodo, docFechamentoDia, docPagamentos, docRelatorioMotoboy } from "../lib/exportacao-relatorios";

const doc: Documento = {
  titulo: "Relatório de teste ✓ — ação", subtitulo: "Período: 01/12/2026", nomeArquivo: "teste",
  secoes: [
    { tipo: "linhas", titulo: "Resumo", linhas: [{ rotulo: "Entregas", valor: 3 }, { rotulo: "TOTAL", valor: { c: 12345 }, destaque: true }] },
    { tipo: "barras", titulo: "Por motoboy", barras: [{ rotulo: "Zé", centavos: 10000 }, { rotulo: "João", centavos: 2345 }] },
    { tipo: "tabela", titulo: "Entregas", colunas: [{ titulo: "Cliente", peso: 2 }, { titulo: "Valor", peso: 1, dinheiro: true }], linhas: [["Maria da Conceição Ávila 😀", { c: 800 }], ["Ana", { c: 900 }]] },
    { tipo: "texto", titulo: "Aviso", paragrafos: ["Texto com acentuação: ção, ã, é, ü."] },
  ],
};

describe("exportação (mensagem, PDF, Excel)", () => {
  it("mensagem: formato de WhatsApp com negrito, dinheiro em reais e barras", () => {
    const t = paraTexto(doc);
    expect(t).toContain("*La Mia Dolce Vita — Delivery*");
    expect(t).toContain("*Resumo*");
    expect(t).toMatch(/\*TOTAL: R\$ 123,45\*/);
    expect(t).toContain("• Maria da Conceição Ávila 😀 · R$ 8,00");
    expect(t).toMatch(/Zé: █+ R\$ 100,00/);
    expect(t).not.toContain(" ");
  });

  it("PDF: gera arquivo válido, com acentos, e não quebra com símbolo que a fonte não tem", async () => {
    const bytes = await paraPdf(doc);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const lido = await PDFDocument.load(bytes);
    expect(lido.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it("PDF: tabela grande vira várias páginas", async () => {
    const grande: Documento = { titulo: "Grande", nomeArquivo: "g", secoes: [{ tipo: "tabela", colunas: [{ titulo: "Linha" }, { titulo: "Valor", dinheiro: true }], linhas: Array.from({ length: 200 }, (_, i) => [`Entrega número ${i + 1} com um texto razoavelmente comprido para quebrar linha na coluna`, { c: i * 100 }]) }] };
    const lido = await PDFDocument.load(await paraPdf(grande));
    expect(lido.getPageCount()).toBeGreaterThan(2);
  });

  it("Excel: dinheiro vira número com formato de moeda", async () => {
    const buf = await paraExcel(doc);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Relatório")!;
    let achou = false;
    ws.eachRow((r) => {
      if (r.getCell(1).value === "TOTAL") { expect(r.getCell(2).value).toBe(123.45); expect(r.getCell(2).numFmt).toContain("R$"); achou = true; }
    });
    expect(achou).toBe(true);
  });
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const HOJE = new Date(Date.UTC(2026, 11, 1));
let n = 0;
const foto = async (u: string, kind: any) => (await salvarEvidencia(prisma, { kind, data: Buffer.concat([JPEG, Buffer.from(String(++n))]), uploadedById: u })).id;

describe("relatórios reais exportados", () => {
  beforeEach(resetDb);

  it("relatório do motoboy, análise, fechamento do dia e pagamentos saem nos 3 formatos", async () => {
    const u = await criarDiretor();
    const ze = await criarMotoboy(prisma, u.id, { fullName: "Zé", modality: "FIXO" });
    const farol = await criarBairro(prisma, u.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
    const shift = await abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: 5000, evidenceId: await foto(u.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
    const rota = await criarRota(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id });
    await registrarPedido(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, routeId: rota.id, neighborhoodId: farol.id, source: "IFOOD", evidenceId: await foto(u.id, "COMANDA"), orderNumber: "3085", customerName: "Maria", ifoodFeeCents: 900 });
    await fecharMotoboy(prisma, { userId: u.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 10, siteFeesCents: 12300, siteReportEvidenceId: await foto(u.id, "RELATORIO_SITE"), reportedCents: 15500, divergenceReason: "Motoboy contou outra entrega" });

    const rel = docRelatorioMotoboy(await relatorioMotoboy(prisma, { motoboyId: ze.id, de: HOJE, ate: HOJE, comPagamentos: true }));
    const t = paraTexto(rel);
    expect(t).toContain("Relatório do motoboy: Zé");
    expect(t).toContain("TOTAL que o motoboy fez: R$ 151,00"); // 123 do site + 8 do iFood + 20 de combustível
    expect(t).toContain("Ajuda de combustível (1 dia(s) trabalhado(s) x R$ 20,00): R$ 20,00");
    expect(t).toContain("#3085");
    expect(t).toContain("Divergência no valor informado");

    const analise = docAnalisePeriodo(await analisarPeriodo(prisma, HOJE, HOJE), await analisarErros(prisma, HOJE, HOJE));
    expect(paraTexto(analise)).toContain("TOTAL pros motoboys: R$ 151,00");
    const dia = docFechamentoDia(await resumoGeral(prisma, shift.id), "2026-12-01");
    expect(paraTexto(dia)).toContain("Dia 01/12/2026");
    const { de, ate } = periodoDoCiclo("PERSONALIZADO", HOJE, { de: HOJE, ate: HOJE });
    const pg = docPagamentos(await resumoPagamentos(prisma, de, ate));
    expect(paraTexto(pg)).toContain("A PAGAR (saldo): R$ 151,00");

    for (const d of [rel, analise, dia, pg]) {
      expect(Buffer.from((await paraPdf(d)).slice(0, 4)).toString()).toBe("%PDF");
      expect((await paraExcel(d)).length).toBeGreaterThan(1000);
    }
  });
});

describe("fotos dentro dos relatórios (valores para analisar e pedidos errados)", () => {
  const png = async (cor: string) => sharp({ create: { width: 900, height: 1200, channels: 3, background: cor } }).jpeg().toBuffer();
  const docFotos: Documento = {
    titulo: "Fechamento do dia", nomeArquivo: "f",
    secoes: [
      { tipo: "fotos", titulo: "Fotos dos valores para analisar", itens: [{ legenda: "#10 · Maria · Calhau · pago R$ 10,00 · tabela R$ 8,00 — Valor diferente da tabela", evidenceId: "a1" }] },
      { tipo: "fotos", titulo: "Fotos dos pedidos errados", itens: [{ legenda: "#11 · 2 cookies · prejuízo R$ 40,00", evidenceId: "a2" }, { legenda: "sem foto salva", evidenceId: "a3" }] },
    ],
  };

  it("prepara as fotos (reduz e ignora a que não abre)", async () => {
    const mapa: Record<string, Buffer | null> = { a1: await png("#cc0000"), a2: await png("#0000cc"), a3: Buffer.from("isso não é uma imagem") };
    const f = await prepararFotos(idsDeFotos(docFotos), async (id) => mapa[id] ?? null);
    expect(f.size).toBe(2);
    expect(f.get("a1")!.largura).toBe(560);
    expect(f.get("a1")!.jpeg.length).toBeLessThan(30000);
  });

  it("PDF e Excel levam as fotos dentro; a foto que falhou aparece como indisponível", async () => {
    const f = await prepararFotos(["a1", "a2"], async () => png("#00aa00"));
    const pdf = await paraPdf(docFotos, f);
    expect(Buffer.from(pdf.slice(0, 4)).toString()).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(3000); // tem imagem dentro
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await paraExcel(docFotos, f)) as unknown as ArrayBuffer);
    expect(wb.getWorksheet("Relatório")!.getImages().length).toBe(2);
    const sem = await paraPdf(docFotos); // sem fotos: não quebra
    expect(Buffer.from(sem.slice(0, 4)).toString()).toBe("%PDF");
  });

  it("mensagem traz as legendas e o link de cada foto", () => {
    const t = paraTexto(docFotos, { baseUrl: "https://exemplo.test" });
    expect(t).toContain("*Fotos dos valores para analisar*");
    expect(t).toContain("Valor diferente da tabela");
    expect(t).toContain("Foto: https://exemplo.test/api/delivery/evidence/a1");
    expect(t).toContain("abrem com o seu login");
  });

  it("limita a quantidade de fotos e avisa quantas ficaram de fora", () => {
    const muitas: Documento = { titulo: "x", nomeArquivo: "x", secoes: [{ tipo: "fotos", itens: Array.from({ length: 30 }, (_, i) => ({ legenda: `f${i}`, evidenceId: `id${i}` })) }] };
    const lim = limitarFotos(muitas, 24);
    expect(idsDeFotos(lim)).toHaveLength(24);
    expect(JSON.stringify(lim)).toContain("6 foto(s) não couberam");
  });
});
