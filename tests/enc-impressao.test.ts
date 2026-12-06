import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { dataDoExpediente } from "../lib/delivery-date";
import { carregarCatalogo } from "../lib/enc-catalogo-db";
import { cancelarEncomenda, criarEncomenda, editarEncomenda } from "../lib/enc-pedidos";
import { registrarPagamentoManual } from "../lib/enc-pagamentos";
import { COLUNAS, codificar, comandaLinhas, comandaTeste, comRodape, linhaTexto, paraBase64, paraEscPos, paraHtml, quebrar, type ComandaDados } from "../lib/enc-impressao";
import { comandasDe, comandasDoDia, historicoDeImpressao, lerImpressora, registrarImpressoes, salvarImpressora } from "../lib/enc-impressao-db";
import { isoDe, somarDias } from "../lib/enc-tempo";
import type { EntradaItem } from "../lib/enc-preco";

const base: ComandaDados = {
  number: 321, customerName: "Maria Clara Souza", phone: "(98) 98888-0001", pickupDate: "2026-12-12", pickupMin: 15 * 60 + 30, modality: "RETIRADA",
  items: [{ kind: "COOKAO", label: "x", sizeCm: 20, category: "TRADICIONAL", massa: "Red Velvet", recheio: "Ninho", flavor: null, quantity: 1, fruits: false, unitPriceCents: 26000, totalCents: 26000 }],
  notes: "Escrever parabéns no cookão", packaging: "Caixa da loja", keyword: "CARAMELO DOURADO", specialType: null, totalCents: 26000, pagoCents: 13000, saldoCents: 13000, statusRotulo: "Confirmada", formasPagamento: ["Pix"],
};
const texto = (l: ReturnType<typeof comandaLinhas>) => l.map(linhaTexto).join("\n");

describe("comanda térmica (conteúdo)", () => {
  it("traz os campos pedidos e nunca passa de 48 colunas", () => {
    const t = texto(comandaLinhas(base));
    for (const e of ["LA MIA DOLCE VITA", "Pedido de Encomenda", "Nº 321", "Maria Clara Souza", "(98) 98888-0001", "12/12/2026", "15:30", "Cookão tradicional 20 cm", "Massa: Red Velvet", "Recheio: Ninho", "Frutas: Não", "Embalagem: Caixa da loja", "Escrever parabéns", "R$ 260,00", "FALTA COBRAR:", "R$ 130,00", "Confirmada", "Pix", "CARAMELO DOURADO", "Obrigado pela preferência!"]) expect(t).toContain(e);
    for (const l of comandaLinhas(base)) expect(linhaTexto(l).length).toBeLessThanOrEqual(COLUNAS);
  });

  it("não imprime campos vazios (sem telefone, embalagem, observação, palavra-chave nem forma de pagamento)", () => {
    const t = texto(comandaLinhas({ ...base, phone: null, packaging: null, notes: null, keyword: null, formasPagamento: [] }));
    for (const x of ["Telefone", "Embalagem", "Obs", "PALAVRA-CHAVE", "Pagamento:"]) expect(t).not.toContain(x);
  });

  it("agrupa mini cookies por sabor e quebra nomes longos sem estourar a linha", () => {
    const itens: ComandaDados["items"] = [
      { kind: "MINI", label: "m", sizeCm: null, category: null, massa: null, recheio: null, flavor: "Red Velvet", quantity: 50, fruits: false, unitPriceCents: 180, totalCents: 9000 },
      { kind: "MINI", label: "m", sizeCm: null, category: null, massa: null, recheio: null, flavor: "Tradicional", quantity: 50, fruits: false, unitPriceCents: 180, totalCents: 9000 },
    ];
    const t = texto(comandaLinhas({ ...base, items: itens, customerName: "Nome Muito Comprido De Cliente Que Passa Da Largura Do Papel Termico De Oitenta Milimetros" }));
    expect(t).toContain("100x Mini cookies 10 g");
    expect(t).toContain("50 Red Velvet");
    for (const linha of t.split("\n")) expect(linha.length).toBeLessThanOrEqual(COLUNAS);
    expect(quebrar("palavra".repeat(12), 20).every((p) => p.length <= 20)).toBe(true);
  });

  it("ESC/POS: inicia, usa CP860, acentos corretos, negrito, e corta no fim (ou não, se desligado)", () => {
    expect(codificar("áãçÇõéíóúÁ", "cp860")).toEqual([0xa0, 0x84, 0x87, 0x80, 0x94, 0x82, 0xa1, 0xa2, 0xa3, 0x86]);
    expect(codificar("ação", "ascii")).toEqual([97, 99, 97, 111]);
    const b = paraEscPos(comandaLinhas(base), { corte: true });
    expect(Array.from(b.slice(0, 5))).toEqual([0x1b, 0x40, 0x1b, 0x74, 3]);
    expect(Array.from(b.slice(-3))).toEqual([0x1d, 0x56, 0x00]); // corte total
    expect(b.includes(0x45)).toBe(true);
    const sem = paraEscPos(comandaLinhas(base), { corte: false });
    expect(Array.from(sem.slice(-3))).not.toEqual([0x1d, 0x56, 0x00]);
    expect(paraBase64(b).length).toBeGreaterThan(100);
  });

  it("prévia em HTML escapa o texto; rodapé com data/hora e teste de impressão", () => {
    const l = comRodape(comandaLinhas({ ...base, customerName: "<b>X</b>" }), new Date("2026-12-12T18:00:00Z"));
    expect(paraHtml(l)).not.toContain("<b>X</b>");
    expect(texto(l)).toMatch(/Impresso em 12\/12\/2026 15:00/);
    expect(texto(comandaTeste({ impressora: "Elgin i9", quando: new Date(), larguraMm: 80 }))).toContain("TESTE DE IMPRESSAO");
  });
});

async function itemCookao(): Promise<EntradaItem> {
  const cat = await carregarCatalogo(prisma);
  return { kind: "COOKAO", sizeCm: 20, massaId: cat.componentes.find((c) => c.role === "MASSA" && c.name === "Tradicional")!.id, recheioId: cat.componentes.find((c) => c.role === "RECHEIO" && c.name === "Brigadeiro")!.id, fruits: false };
}
function dataUtil(min: number) { let d = somarDias(dataDoExpediente(), min); while (d.getUTCDay() === 0) d = somarDias(d, 1); return isoDe(d); }

describe("controle de impressão", () => {
  beforeEach(resetDb);

  async function nova(admin: { id: string }, nome: string, hora: number, dia: string) {
    return criarEncomenda(prisma, { userId: admin.id, attendantId: admin.id, attendantName: "Ana", itens: [await itemCookao()], customerName: nome, phone: "5598988880001", dataIso: dia, minutos: hora, ehAdmin: true });
  }

  it("não impressa → impressa → alterada (encomenda mudou) → falha; falha não conta como impressa", async () => {
    const admin = await criarDiretor();
    const dia = dataUtil(5);
    const a = await nova(admin, "Cliente A", 13 * 60, dia);
    let [c] = await comandasDe(prisma, [a.id]);
    expect(c.impressao.status).toBe("NAO_IMPRESSA");

    await registrarImpressoes(prisma, { userId: admin.id, userName: "Ana", itens: [{ orderId: a.id, hash: c.hash, status: "ENVIADA", mode: "QZ" }] });
    [c] = await comandasDe(prisma, [a.id]);
    expect(c.impressao.status).toBe("IMPRESSA");
    expect(c.impressao.ultima?.por).toBe("Ana");

    // a encomenda muda depois de impressa
    const o = await prisma.customOrder.findUniqueOrThrow({ where: { id: a.id } });
    await editarEncomenda(prisma, { id: a.id, userId: admin.id, versaoEsperada: o.version, notes: "Trocar a decoração", ehAdmin: true });
    [c] = await comandasDe(prisma, [a.id]);
    expect(c.impressao.status).toBe("ALTERADA");

    // reimprimir com o conteúdo novo volta a IMPRESSA; uma falha depois marca FALHA
    await registrarImpressoes(prisma, { userId: admin.id, userName: "Ana", itens: [{ orderId: a.id, hash: c.hash, status: "ENVIADA", mode: "QZ" }] });
    expect((await comandasDe(prisma, [a.id]))[0].impressao.status).toBe("IMPRESSA");
    await registrarImpressoes(prisma, { userId: admin.id, userName: "Bia", itens: [{ orderId: a.id, hash: c.hash, status: "FALHA", error: "Impressora desligada", mode: "QZ" }] });
    const f = (await comandasDe(prisma, [a.id]))[0];
    expect(f.impressao.status).toBe("FALHA");
    expect(f.impressao.ultima?.erro).toBe("Impressora desligada");
    expect((await historicoDeImpressao(prisma, a.id)).length).toBe(3);
  });

  it("pagamento recebido depois de impressa também marca como alterada (o saldo mudou)", async () => {
    const admin = await criarDiretor();
    const a = await nova(admin, "Cliente A", 13 * 60, dataUtil(5));
    const [c] = await comandasDe(prisma, [a.id]);
    await registrarImpressoes(prisma, { userId: admin.id, userName: "Ana", itens: [{ orderId: a.id, hash: c.hash, status: "ENVIADA", mode: "QZ" }] });
    await registrarPagamentoManual(prisma, { orderId: a.id, userId: admin.id, method: "DINHEIRO", amountCents: 5000 });
    expect((await comandasDe(prisma, [a.id]))[0].impressao.status).toBe("ALTERADA");
  });

  it("comandas do dia saem por horário, sem canceladas; só as de outro dia ficam de fora", async () => {
    const admin = await criarDiretor();
    const dia = dataUtil(6), outro = dataUtil(7);
    const tarde = await nova(admin, "Tarde", 16 * 60, dia);
    const manha = await nova(admin, "Manha", 12 * 60, dia);
    const cancel = await nova(admin, "Cancelada", 14 * 60, dia);
    await nova(admin, "Outro dia", 12 * 60, outro);
    await cancelarEncomenda(prisma, { id: cancel.id, userId: admin.id, nivel: "ADMIN", motivo: "Cliente desistiu" });
    const lista = await comandasDoDia(prisma, dia);
    expect(lista.map((x) => x.customerName)).toEqual(["Manha", "Tarde"]);
    expect(lista.map((x) => x.id)).toEqual([manha.id, tarde.id]);
  });

  it("registro ignora encomenda inexistente e grava quem/quando/modo", async () => {
    const admin = await criarDiretor();
    const a = await nova(admin, "Cliente A", 13 * 60, dataUtil(5));
    const r = await registrarImpressoes(prisma, { userId: admin.id, userName: "Ana", batchId: "lote-1", itens: [{ orderId: a.id, hash: "abc12345", status: "ENVIADA", mode: "NAVEGADOR" }, { orderId: "nao-existe", hash: "abc12345", status: "ENVIADA", mode: "QZ" }] });
    expect(r.gravados).toBe(1);
    const p = await prisma.orderPrint.findFirstOrThrow({ where: { orderId: a.id } });
    expect([p.userName, p.mode, p.batchId]).toEqual(["Ana", "NAVEGADOR", "lote-1"]);
    expect(await prisma.orderEvent.count({ where: { orderId: a.id, action: "COMANDA_IMPRESSA" } })).toBe(1);
  });

  it("configuração da impressora: padrão, salva e recusa largura inválida", async () => {
    expect(await lerImpressora(prisma)).toMatchObject({ printerName: null, paperWidthMm: 80, autoCut: true, autoPrintOnCreate: false });
    const c = await salvarImpressora(prisma, { printerName: " Elgin i9 ", connection: "ETHERNET", paperWidthMm: 80, autoCut: false, autoPrintOnCreate: true });
    expect(c).toMatchObject({ printerName: "Elgin i9", connection: "ETHERNET", autoCut: false, autoPrintOnCreate: true });
    await expect(salvarImpressora(prisma, { ...c, paperWidthMm: 70 })).rejects.toThrow(/58 ou 80/);
  });
});
