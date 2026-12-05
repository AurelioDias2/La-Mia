import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { registrarPedido } from "../lib/delivery-pedidos";
import { fecharMotoboy } from "../lib/delivery-fechamento";
import { definirTotalDoDia } from "../lib/delivery-ajuste-total";
import { diasComExpediente, valoresDoDia } from "../lib/delivery-valores-dia";

const sessao = vi.hoisted(() => ({ level: "ADMIN" as "ADMIN" | "RESPONSAVEL" | "ATENDENTE" | null }));
vi.mock("@/lib/session", async (orig) => {
  const real = await orig<typeof import("../lib/session")>();
  return { ...real, requireDelivery: async () => (sessao.level ? { session: { user: { id: "u", role: "FUNCIONARIO" } }, level: sessao.level, error: null } : { session: null, level: null, error: "ACESSO_NAO_AUTORIZADO" as const }) };
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const foto = async (u: string, kind: any = "COMANDA") => (await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: u })).id;
const ONTEM = new Date(Date.UTC(2026, 11, 4));

describe("valores dos motoboys por dia (dia já encerrado)", () => {
  beforeEach(resetDb);

  async function cenario() {
    const adm = await criarDiretor();
    const ze = await criarMotoboy(prisma, adm.id, { fullName: "Zé", modality: "FIXO" });
    const bia = await criarMotoboy(prisma, adm.id, { fullName: "Bia", modality: "FIXO" });
    const folga = await criarMotoboy(prisma, adm.id, { fullName: "Folga", modality: "EXTRA" });
    const farol = await criarBairro(prisma, adm.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
    const shift = await abrirExpediente(prisma, { userId: adm.id, businessDate: ONTEM, openingCashCents: 0, evidenceId: await foto(adm.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id, bia.id, folga.id] });
    const ped = async (m: string, n: string) => registrarPedido(prisma, { userId: adm.id, shiftId: shift.id, motoboyId: m, neighborhoodId: farol.id, source: "IFOOD", evidenceId: await foto(adm.id), orderNumber: n, ifoodFeeCents: 1000 } as any);
    await ped(ze.id, "1"); await ped(ze.id, "2"); await ped(bia.id, "3");
    await fecharMotoboy(prisma, { userId: adm.id, shiftId: shift.id, motoboyId: ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4000, divergenceReason: "Disse que fez mais uma" }); // calculado 3600 → divergente
    await fecharMotoboy(prisma, { userId: adm.id, shiftId: shift.id, motoboyId: bia.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 2800 });
    await prisma.deliveryShift.update({ where: { id: shift.id }, data: { status: "FECHADO", closedAt: new Date(), closedById: adm.id } }); // dia encerrado
    return { adm, ze, bia, folga, shift };
  }

  it("lista o dia com quanto cada motoboy fez; quem não trabalhou fica de fora; o total bate", async () => {
    const c = await cenario();
    const v = await valoresDoDia(prisma, ONTEM);
    expect(v.status).toBe("FECHADO");
    expect(v.motoboys.map((m) => m.nome)).toEqual(["Bia", "Zé"]);
    const ze = v.motoboys.find((m) => m.nome === "Zé")!;
    expect(ze).toMatchObject({ entregas: 2, calculadoCents: 3600, totalCents: 3600, informadoCents: 4000, ajuste: null });
    expect(ze.divergencia).toMatchObject({ status: "PENDENTE", closingId: expect.any(String) });
    expect(v.motoboys.find((m) => m.nome === "Bia")!).toMatchObject({ totalCents: 2800, divergencia: null });
    expect(v.totalCents).toBe(6400);
    expect(c.folga.id).toBeTruthy();
    expect((await diasComExpediente(prisma))[0]).toEqual({ data: "2026-12-04", status: "FECHADO" });
  });

  it("a Administração muda o valor de um motoboy num dia já encerrado e a lista mostra o novo total", async () => {
    const c = await cenario();
    await prisma.$transaction((tx) => definirTotalDoDia(tx, { userId: c.adm.id, data: ONTEM, motoboyId: c.ze.id, totalCents: 4200, motivo: "Conferi a foto do site" }));
    const v = await valoresDoDia(prisma, ONTEM);
    const ze = v.motoboys.find((m) => m.nome === "Zé")!;
    expect(ze).toMatchObject({ calculadoCents: 3600, totalCents: 4200, ajuste: { totalCents: 4200, motivo: "Conferi a foto do site" } });
    expect(v.totalCents).toBe(7000);
  });

  it("dia sem expediente dá erro claro; a rota só abre pra Administração e Responsável", async () => {
    await cenario();
    await expect(valoresDoDia(prisma, new Date(Date.UTC(2020, 0, 1)))).rejects.toThrow("expediente");
    const rota = await import("../app/api/delivery/valores-do-dia/route");
    const get = async (q = "") => { const r: Response = await rota.GET(new Request(`http://localhost/api/delivery/valores-do-dia${q}`)); return { status: r.status, body: await r.json().catch(() => null) }; };
    sessao.level = "ATENDENTE";
    expect((await get("?data=2026-12-04")).status).toBe(403);
    sessao.level = null;
    expect((await get("?data=2026-12-04")).status).toBe(401);
    sessao.level = "RESPONSAVEL";
    const r = await get("?data=2026-12-04");
    expect(r.status).toBe(200);
    expect(r.body.dia.motoboys).toHaveLength(2);
    expect((await get("?data=abc")).status).toBe(400);
    sessao.level = "ADMIN";
    const lista = await get();
    expect(lista.body.dia).toBeNull();
    expect(lista.body.dias[0].data).toBe("2026-12-04");
  });
});
