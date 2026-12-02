import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { criarRota, registrarPedido, cancelarPedido } from "../lib/delivery-pedidos";
import { registrarReenvio, registrarRetorno, registrarTaxaExtra } from "../lib/delivery-ocorrencias";
import { analisarPeriodo } from "../lib/delivery-analises";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const D1 = new Date(Date.UTC(2026, 11, 1));
const D2 = new Date(Date.UTC(2026, 11, 2));
const foto = async (u: string, kind: any = "COMANDA") => (await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: u })).id;

describe("análises por motoboy", () => {
  beforeEach(resetDb);

  it("soma por motoboy: tabela + manual + adicionais; separa o que foi taxa manual (a avaliar); ignora cancelado", async () => {
    const u = await criarDiretor();
    const ze = await criarMotoboy(prisma, u.id, { fullName: "Zé", modality: "FIXO" });
    const beto = await criarMotoboy(prisma, u.id, { fullName: "Beto", modality: "EXTRA" });
    const farol = await criarBairro(prisma, u.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
    const abrir = async (d: Date) => abrirExpediente(prisma, { userId: u.id, businessDate: d, openingCashCents: 0, evidenceId: await foto(u.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id, beto.id] });
    const s1 = await abrir(D1);
    const s2 = await abrir(D2);

    const ped = async (s: { id: string }, moto: string, n: string, extra: Record<string, unknown>) =>
      registrarPedido(prisma, { userId: u.id, shiftId: s.id, motoboyId: moto, source: "IFOOD", evidenceId: await foto(u.id), orderNumber: n, ...extra } as any);

    // Zé, dia 1: 2 entregas da tabela (R$ 8 cada, iFood cobrou R$ 10) + 1 bairro fora da tabela com valor digitado (R$ 9)
    await ped(s1, ze.id, "A", { neighborhoodId: farol.id, ifoodFeeCents: 1000 });
    await ped(s1, ze.id, "B", { neighborhoodId: farol.id, ifoodFeeCents: 1000 });
    await ped(s1, ze.id, "C", { neighborhoodRaw: "Bairro Novo", typedFeeCents: 900, ifoodFeeCents: 1200 });
    // Zé, dia 2: mais 1 da tabela
    await ped(s2, ze.id, "D", { neighborhoodId: farol.id, ifoodFeeCents: 1000 });
    // Beto: 1 cancelada (não conta) + 1 manual já contabilizada no site próprio (não soma no pagamento)
    const cancelada = await ped(s1, beto.id, "E", { neighborhoodId: farol.id, ifoodFeeCents: 1000 });
    await cancelarPedido(prisma, { userId: u.id, orderId: cancelada.id, reason: "Lançado errado" });
    await registrarPedido(prisma, { userId: u.id, shiftId: s1.id, motoboyId: beto.id, source: "MANUAL", evidenceId: await foto(u.id), neighborhoodId: farol.id, typedFeeCents: 800, manualReason: "Cliente ligou", alreadyInOwnSite: true });

    // Adicionais do Zé: reentrega R$ 8, retorno R$ 6, taxa extra R$ 10
    const rota = await criarRota(prisma, { userId: u.id, shiftId: s1.id, motoboyId: ze.id });
    await registrarReenvio(prisma, { userId: u.id, shiftId: s1.id, origin: "IFOOD", motoboyId: ze.id, routeId: rota.id, errorType: "SABOR_INCORRETO", description: "Sabor trocado", reentregaFeeCents: 800, products: [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1600 }], evidenceId: await foto(u.id, "COMANDA_REENVIO") });
    await registrarRetorno(prisma, { userId: u.id, shiftId: s1.id, motoboyId: ze.id, reason: "DEVOLVER_A_LOJA", description: "Devolveu à loja", amountCents: 600, evidenceId: await foto(u.id, "RETORNO") });
    await registrarTaxaExtra(prisma, { userId: u.id, shiftId: s1.id, motoboyId: ze.id, reason: "ESPERA_ADICIONAL", description: "Esperou 20 min", requestedCents: 1000, registeredCents: 1000, evidenceId: await foto(u.id, "TAXA_EXTRA") });

    const r = await analisarPeriodo(prisma, D1, D2);
    const z = r.motoboys.find((m) => m.nome === "Zé")!;
    expect(z).toMatchObject({ dias: 2, ifood: 4, manuais: 0, taxasInternasCents: 3300, taxasManuaisCents: 900, taxasManuaisQtd: 1, reentregaCents: 800, retornoCents: 600, extrasCents: 1000, totalCents: 3300 + 800 + 600 + 1000 + 4000, ajudaCombustivelCents: 4000 }); // 2 dias trabalhados × R$ 20 (mesmo sem fechar)
    expect(z.diferencaIfoodCents).toBe(200 + 200 + 300 + 200); // (iFood − interna), só pra análise

    const b = r.motoboys.find((m) => m.nome === "Beto")!;
    expect(b).toMatchObject({ ifood: 0, manuais: 1, taxasInternasCents: 0, totalCents: 2000 }); // cancelada fora; manual já no site próprio não soma

    // a lista pra avaliar tem o bairro fora da tabela com o valor digitado
    const manual = r.taxasManuais.find((t) => t.bairro === "Bairro Novo")!;
    expect(manual).toMatchObject({ motoboyNome: "Zé", valorCents: 900, ifoodCents: 1200, tabelaCents: null, data: "2026-12-01" });
    expect(r.totais.taxasManuaisQtd).toBe(1);

    // período de 1 dia só enxerga aquele dia
    const so1 = await analisarPeriodo(prisma, D2, D2);
    expect(so1.motoboys.find((m) => m.nome === "Zé")).toMatchObject({ dias: 1, ifood: 1, taxasInternasCents: 800, totalCents: 2800 });
  });
});
