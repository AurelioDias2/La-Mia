import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { formatBRL, parseBRL } from "../lib/money";
import { buscarBairros, normalizarTexto } from "../lib/bairros";
import { dataDoExpediente } from "../lib/delivery-date";
import { detectarImagem, salvarEvidencia } from "../lib/storage";
import { abrirExpediente, adicionarMotoboyAoExpediente, RegraDeliveryError } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy, editarBairro, editarMotoboy } from "../lib/delivery-cadastros";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const HOJE = new Date(Date.UTC(2026, 11, 1));

describe("dinheiro em centavos", () => {
  it("lê os formatos que as pessoas digitam", () => {
    expect(parseBRL("100")).toBe(10000);
    expect(parseBRL("R$ 1.234,56")).toBe(123456);
    expect(parseBRL("8,5")).toBe(850);
    expect(parseBRL("100.50")).toBe(10050);
    expect(parseBRL("1.234")).toBe(123400); // milhar, não 1,234
    expect(parseBRL("0")).toBe(0);
  });
  it("recusa lixo e negativo", () => {
    expect(parseBRL("")).toBeNull();
    expect(parseBRL("abc")).toBeNull();
    expect(parseBRL("-5")).toBeNull();
    expect(parseBRL("1,234,5")).toBeNull();
  });
  it("soma sem erro de ponto flutuante (0,10 + 0,20)", () => {
    expect(parseBRL("0,10")! + parseBRL("0,20")!).toBe(30);
  });
  it("formata em reais", () => {
    expect(formatBRL(123456).replace(/\s/g, " ")).toBe("R$ 1.234,56");
  });
});

describe("dia do expediente", () => {
  it("usa a data da loja, não a do servidor (22h em São Luís ainda é o mesmo dia)", () => {
    // 01/12/2026 22:00 em UTC-3 = 02/12 01:00 UTC
    expect(dataDoExpediente(new Date("2026-12-02T01:00:00Z")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    // 02/12 00:30 local = 02/12 03:30 UTC
    expect(dataDoExpediente(new Date("2026-12-02T03:30:00Z")).toISOString()).toBe("2026-12-02T00:00:00.000Z");
  });
});

describe("busca de bairros", () => {
  const lista = [
    { id: "1", name: "Ponta do Farol", aliases: ["P. do Farol"] },
    { id: "2", name: "Calhau", aliases: [] },
    { id: "3", name: "Renascença", aliases: ["Renascenca II"] },
    { id: "4", name: "Ponta d'Areia", aliases: [] },
  ];
  it("ignora acento, caixa e pontuação", () => {
    expect(normalizarTexto("  Renascença!! ")).toBe("renascenca");
    expect(buscarBairros(lista, "renascenca")[0].id).toBe("3");
    expect(buscarBairros(lista, "p do farol")[0].id).toBe("1");
  });
  it("devolve todas as candidatas quando há dúvida (nunca escolhe sozinho)", () => {
    const r = buscarBairros(lista, "ponta");
    expect(r.map((b) => b.id).sort()).toEqual(["1", "4"]);
  });
  it("nome exato vem antes de 'contém'", () => {
    expect(buscarBairros(lista, "calhau")[0].id).toBe("2");
  });
  it("busca vazia não sugere nada", () => {
    expect(buscarBairros(lista, "  ")).toEqual([]);
  });
});

describe("fotos/comprovantes", () => {
  beforeEach(resetDb);
  it("só aceita imagem de verdade, mesmo que o nome/tipo digam outra coisa", async () => {
    const d = await criarDiretor();
    expect(detectarImagem(JPEG)).toBe("image/jpeg");
    await expect(
      salvarEvidencia(prisma, { kind: "CAIXA_ABERTURA", data: Buffer.from("<script>alert(1)</script>............"), uploadedById: d.id })
    ).rejects.toThrow(/não é uma foto/);
    const ok = await salvarEvidencia(prisma, { kind: "CAIXA_ABERTURA", data: JPEG, uploadedById: d.id });
    expect(ok.mimeType).toBe("image/jpeg");
  });
});

describe("abertura de expediente", () => {
  beforeEach(resetDb);

  async function foto(userId: string) {
    return (await salvarEvidencia(prisma, { kind: "CAIXA_ABERTURA", data: JPEG, uploadedById: userId })).id;
  }
  async function motoboy(userId: string, nome = "Zé") {
    return criarMotoboy(prisma, userId, { fullName: nome, modality: "FIXO" });
  }

  it("abre com foto, valor e motoboys", async () => {
    const u = await criarDiretor();
    const m = await motoboy(u.id);
    const s = await abrirExpediente(prisma, {
      userId: u.id, businessDate: HOJE, openingCashCents: 10000, evidenceId: await foto(u.id), motoboyIds: [m.id],
    });
    expect(s.status).toBe("ABERTO");
    expect(await prisma.deliveryShiftMotoboy.count({ where: { shiftId: s.id } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "DELIVERY_SHIFT_OPENED" } })).toBe(1);
  });

  it("não abre sem foto (validado no servidor)", async () => {
    const u = await criarDiretor();
    await expect(
      abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: 10000, evidenceId: null, motoboyIds: [] })
    ).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    expect(await prisma.deliveryShift.count()).toBe(0);
  });

  it("não abre com foto de outra pessoa nem foto já usada", async () => {
    const a = await criarDiretor();
    const b = await criarDiretor();
    const fotoDeA = await foto(a.id);
    await expect(
      abrirExpediente(prisma, { userId: b.id, businessDate: HOJE, openingCashCents: 0, evidenceId: fotoDeA, motoboyIds: [] })
    ).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });

    await abrirExpediente(prisma, { userId: a.id, businessDate: HOJE, openingCashCents: 0, evidenceId: fotoDeA, motoboyIds: [] });
    const amanha = new Date(Date.UTC(2026, 11, 2));
    await expect(
      abrirExpediente(prisma, { userId: a.id, businessDate: amanha, openingCashCents: 0, evidenceId: fotoDeA, motoboyIds: [] })
    ).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
  });

  it("só 1 expediente por dia", async () => {
    const u = await criarDiretor();
    await abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: 0, evidenceId: await foto(u.id), motoboyIds: [] });
    await expect(
      abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: 0, evidenceId: await foto(u.id), motoboyIds: [] })
    ).rejects.toMatchObject({ codigo: "EXPEDIENTE_JA_ABERTO" });
  });

  it("recusa valor negativo e motoboy inativo", async () => {
    const u = await criarDiretor();
    await expect(
      abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: -1, evidenceId: await foto(u.id), motoboyIds: [] })
    ).rejects.toMatchObject({ codigo: "VALOR_INVALIDO" });

    const m = await motoboy(u.id);
    await editarMotoboy(prisma, u.id, m.id, { active: false });
    await expect(
      abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: 0, evidenceId: await foto(u.id), motoboyIds: [m.id] })
    ).rejects.toMatchObject({ codigo: "MOTOBOY_INVALIDO" });
  });

  it("motoboy que entra depois fica marcado como 'addedLate' e não duplica", async () => {
    const u = await criarDiretor();
    const s = await abrirExpediente(prisma, { userId: u.id, businessDate: HOJE, openingCashCents: 0, evidenceId: await foto(u.id), motoboyIds: [] });
    const m = await motoboy(u.id);
    const v = await adicionarMotoboyAoExpediente(prisma, { userId: u.id, shiftId: s.id, motoboyId: m.id });
    expect(v.addedLate).toBe(true);
    await expect(
      adicionarMotoboyAoExpediente(prisma, { userId: u.id, shiftId: s.id, motoboyId: m.id })
    ).rejects.toBeInstanceOf(RegraDeliveryError);
  });
});

describe("cadastros do Delivery", () => {
  beforeEach(resetDb);

  it("taxa do bairro: histórico só quando a taxa muda de verdade", async () => {
    const u = await criarDiretor();
    const b = await criarBairro(prisma, u.id, { name: "Ponta do Farol", aliases: ["P. do Farol"], internalFeeCents: 800 });
    await editarBairro(prisma, u.id, b.id, { aliases: ["P. do Farol", "Farol"] }); // não muda taxa
    expect(await prisma.neighborhoodFeeHistory.count({ where: { neighborhoodId: b.id } })).toBe(1);
    await editarBairro(prisma, u.id, b.id, { internalFeeCents: 900 });
    const hist = await prisma.neighborhoodFeeHistory.findMany({ where: { neighborhoodId: b.id }, orderBy: { changedAt: "asc" } });
    expect(hist.map((h) => h.feeCents)).toEqual([800, 900]);
  });

  it("mudar a chave Pix de quem já tinha marca pra conferência; o cadastro inicial não", async () => {
    const u = await criarDiretor();
    const m = await criarMotoboy(prisma, u.id, { fullName: "João", modality: "FIXO", pixKeyType: "CPF", pixKey: "111", pixHolderName: "João" });
    expect(m.pixPendingReview).toBe(false);

    const semMudar = await editarMotoboy(prisma, u.id, m.id, { nickname: "Jota" });
    expect(semMudar.pixPendingReview).toBe(false);

    const mudou = await editarMotoboy(prisma, u.id, m.id, { pixKey: "222" });
    expect(mudou.pixPendingReview).toBe(true);
    const log = await prisma.auditLog.findFirst({ where: { action: "MOTOBOY_PIX_CHANGED", targetId: m.id } });
    expect((log!.metadata as any).antes.pixKey).toBe("111");
  });
});
