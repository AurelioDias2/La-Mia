import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { registrarPedido, alterarValorEntrega } from "../lib/delivery-pedidos";
import { relatorioMotoboy } from "../lib/delivery-relatorio-motoboy";
import { analisarPeriodo } from "../lib/delivery-analises";
import { dataDoExpediente } from "../lib/delivery-date";
import { fecharMotoboy, resumoGeral, anexarExtratoMaquininha } from "../lib/delivery-fechamento";
import { decidirDivergencia, divergenciasPendentes } from "../lib/delivery-divergencia";
import { statusDaDivergencia } from "../lib/delivery-divergencia-status";
import { checklistDoDia } from "../lib/delivery-checklist";

const sessao = vi.hoisted(() => ({ level: "ADMIN" as "ADMIN" | "RESPONSAVEL" | "ATENDENTE" | null, userId: "u-teste" }));
vi.mock("@/lib/session", async (orig) => {
  const real = await orig<typeof import("../lib/session")>();
  return { ...real, requireDelivery: async () => (sessao.level ? { session: { user: { id: sessao.userId, role: "FUNCIONARIO" } }, level: sessao.level, error: null } : { session: null, level: null, error: "ACESSO_NAO_AUTORIZADO" as const }) };
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const foto = async (u: string, kind: any = "COMANDA") => (await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: u })).id;

describe("divergência do fechamento: a equipe justifica, a Administração decide", () => {
  beforeEach(resetDb);

  async function cenario() {
    const adm = await criarDiretor();
    const ze = await criarMotoboy(prisma, adm.id, { fullName: "Zé", modality: "FIXO" });
    const farol = await criarBairro(prisma, adm.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
    const hoje = dataDoExpediente();
    const shift = await abrirExpediente(prisma, { userId: adm.id, businessDate: hoje, openingCashCents: 0, evidenceId: await foto(adm.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
    const pedidos: string[] = [];
    for (const n of ["1", "2", "3"]) {
      const o = await registrarPedido(prisma, { userId: adm.id, shiftId: shift.id, motoboyId: ze.id, neighborhoodId: farol.id, source: "IFOOD", evidenceId: await foto(adm.id), orderNumber: n, ifoodFeeCents: 1000 } as any);
      pedidos.push(o.id);
    }
    return { adm, ze, shift, hoje, pedidos }; // R$ 24 + R$ 20 de ajuda = R$ 44 calculados
  }
  const fechar = (c: Awaited<ReturnType<typeof cenario>>, informado: number, motivo = "Motoboy disse que fez mais uma") =>
    fecharMotoboy(prisma, { userId: c.adm.id, shiftId: c.shift.id, motoboyId: c.ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: informado, divergenceReason: motivo });

  it("fechamento com divergência nasce PENDENTE; sem divergência fica NENHUMA", async () => {
    const c = await cenario();
    const f = await fechar(c, 5000);
    expect(f.divergenceCents).toBe(600);
    expect(f.divergenceStatus).toBe("PENDENTE");
    const p = await divergenciasPendentes(prisma);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ nome: "Zé", calculadoCents: 4400, informadoCents: 5000, divergenciaCents: 600 });

    const c2 = await cenario2();
    const f2 = await fecharMotoboy(prisma, { userId: c2.adm.id, shiftId: c2.shift.id, motoboyId: c2.ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4400 });
    expect(f2.divergenceStatus).toBe("NENHUMA");
  });
  async function cenario2() {
    await resetDb();
    return cenario();
  }

  it("o checklist do dia avisa que a divergência espera a Administração e some depois da decisão", async () => {
    const c = await cenario();
    await fechar(c, 5000);
    let itens = (await checklistDoDia(prisma, { admin: true, hoje: c.hoje })) as any;
    let item = (itens.itens ?? itens).find((i: any) => i.id === "divergencias");
    expect(item).toMatchObject({ estado: "atencao", titulo: "Divergências esperando a Administração" });
    expect(itens.itens.find((i: any) => i.id === "adm-divergencias")).toMatchObject({ estado: "pendente", grupo: "ADMIN" });
    const f = await prisma.motoboyClosing.findFirstOrThrow();
    await prisma.$transaction((tx) => decidirDivergencia(tx, { userId: c.adm.id, closingId: f.id, decisao: "MANTER" }));
    itens = (await checklistDoDia(prisma, { admin: true, hoje: c.hoje })) as any;
    item = (itens.itens ?? itens).find((i: any) => i.id === "divergencias");
    expect(item.estado).toBe("atencao");
    expect(item.titulo).toBe("Divergências no valor informado pelos motoboys");
    expect(itens.itens.find((i: any) => i.id === "adm-divergencias")).toMatchObject({ estado: "ok" });
  });

  it("APROVAR: vale o valor do motoboy (total do dia e pagamento) e o cálculo original continua guardado", async () => {
    const c = await cenario();
    const f = await fechar(c, 5000);
    await prisma.$transaction((tx) => decidirDivergencia(tx, { userId: c.adm.id, closingId: f.id, decisao: "APROVAR", nota: "Conferi, é isso mesmo" }));
    const depois = await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } });
    expect(depois).toMatchObject({ divergenceStatus: "APROVADA", divergenceDecidedById: c.adm.id, divergenceDecisionNote: "Conferi, é isso mesmo", calculatedCents: 4400, reportedCents: 5000 });
    const rel = await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: c.hoje, ate: c.hoje, comPagamentos: false });
    expect(rel.totais.totalCents).toBe(5000);
    expect(rel.dias[0].totalBaseCents).toBe(4400);
    const an = await analisarPeriodo(prisma, c.hoje, c.hoje);
    expect(an.totais.totalCents).toBe(5000);
    expect(await divergenciasPendentes(prisma)).toHaveLength(0);
    expect(await prisma.auditLog.count({ where: { action: "MOTOBOY_DIVERGENCE_DECIDED" } })).toBe(1);
  });

  it("MANTER: vale o valor do sistema; desfaz um ajuste anterior do dia", async () => {
    const c = await cenario();
    const f = await fechar(c, 5000);
    await prisma.$transaction((tx) => decidirDivergencia(tx, { userId: c.adm.id, closingId: f.id, decisao: "APROVAR" }));
    expect(await prisma.motoboyDayAdjustment.count()).toBe(1);
    await prisma.$transaction((tx) => decidirDivergencia(tx, { userId: c.adm.id, closingId: f.id, decisao: "MANTER", nota: "Voltei atrás" }));
    expect((await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } })).divergenceStatus).toBe("MANTIDA");
    expect(await prisma.motoboyDayAdjustment.count()).toBe(0);
    const rel = await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: c.hoje, ate: c.hoje, comPagamentos: false });
    expect(rel.totais.totalCents).toBe(4400);
  });

  it("AJUSTAR: a Administração define outro valor (com motivo obrigatório)", async () => {
    const c = await cenario();
    const f = await fechar(c, 5000);
    await expect(prisma.$transaction((tx) => decidirDivergencia(tx, { userId: c.adm.id, closingId: f.id, decisao: "AJUSTAR", nota: "ok ok" }))).rejects.toThrow("quanto o motoboy fez");
    await expect(prisma.$transaction((tx) => decidirDivergencia(tx, { userId: c.adm.id, closingId: f.id, decisao: "AJUSTAR", totalCents: 4700, nota: "" }))).rejects.toThrow("por que");
    await prisma.$transaction((tx) => decidirDivergencia(tx, { userId: c.adm.id, closingId: f.id, decisao: "AJUSTAR", totalCents: 4700, nota: "Foram só 2 a mais" }));
    expect((await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } })).divergenceStatus).toBe("AJUSTADA");
    const rel = await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: c.hoje, ate: c.hoje, comPagamentos: false });
    expect(rel.totais.totalCents).toBe(4700);
  });

  it("fechamento sem divergência ou anulado não pode ser decidido", async () => {
    const c = await cenario();
    const f = await fecharMotoboy(prisma, { userId: c.adm.id, shiftId: c.shift.id, motoboyId: c.ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4400 });
    await expect(prisma.$transaction((tx) => decidirDivergencia(tx, { userId: c.adm.id, closingId: f.id, decisao: "APROVAR" }))).rejects.toThrow("não tem divergência");
    await expect(prisma.$transaction((tx) => decidirDivergencia(tx, { userId: c.adm.id, closingId: "nao-existe", decisao: "APROVAR" }))).rejects.toThrow("não encontrado");
  });

  it("se o valor das entregas muda depois e a divergência muda, volta a ficar PENDENTE; se some, vira NENHUMA", async () => {
    const c = await cenario();
    const f = await fechar(c, 5000);
    await prisma.$transaction((tx) => decidirDivergencia(tx, { userId: c.adm.id, closingId: f.id, decisao: "MANTER" }));
    // a Administração aumenta uma entrega em R$ 1,00: calculado 4500, informado 5000 → divergência 500 (outra conta)
    await prisma.$transaction((tx) => alterarValorEntrega(tx, { userId: c.adm.id, orderId: c.pedidos[0], valueCents: 900 }));
    let atual = await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } });
    expect(atual.divergenceCents).toBe(500);
    expect(atual.divergenceStatus).toBe("PENDENTE");
    // e se passar a bater exatamente com o que o motoboy disse: R$ 5 a mais na entrega
    await prisma.$transaction((tx) => alterarValorEntrega(tx, { userId: c.adm.id, orderId: c.pedidos[1], valueCents: 1300 }));
    atual = await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } });
    expect(atual.divergenceCents).toBe(0);
    expect(atual.divergenceStatus).toBe("NENHUMA");
  });

  it("statusDaDivergencia: regra pura", () => {
    expect(statusDaDivergencia("NENHUMA", 0, 0)).toBe("NENHUMA");
    expect(statusDaDivergencia("NENHUMA", 0, 300)).toBe("PENDENTE");
    expect(statusDaDivergencia("APROVADA", 300, 300)).toBe("APROVADA");
    expect(statusDaDivergencia("APROVADA", 300, 200)).toBe("PENDENTE");
    expect(statusDaDivergencia("MANTIDA", 300, 0)).toBe("NENHUMA");
  });

  it("o resumo do fechamento traz o status e o ajuste da Administração", async () => {
    const c = await cenario();
    const f = await fechar(c, 5000);
    await prisma.$transaction((tx) => decidirDivergencia(tx, { userId: c.adm.id, closingId: f.id, decisao: "APROVAR", nota: "ok" }));
    const r = await resumoGeral(prisma, c.shift.id);
    expect(r.motoboys[0].fechamento).toMatchObject({ divergenceStatus: "APROVADA", divergenceDecisionNote: "ok" });
    expect(r.motoboys[0].ajusteAdm).toMatchObject({ totalCents: 5000, baseCents: 4400 });
  });

  it("a rota de decisão só aceita a Administração", async () => {
    const c = await cenario();
    const f = await fechar(c, 5000);
    sessao.userId = c.adm.id;
    const rota = await import("../app/api/delivery/divergencias/route");
    const post = async (corpo: unknown) => {
      const res: Response = await rota.POST(new Request("http://localhost/api/delivery/divergencias", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) }));
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    for (const nivel of ["RESPONSAVEL", "ATENDENTE"] as const) {
      sessao.level = nivel;
      expect((await post({ closingId: f.id, decisao: "APROVAR" })).status).toBe(403);
    }
    sessao.level = null;
    expect((await post({ closingId: f.id, decisao: "APROVAR" })).status).toBe(401);
    expect((await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } })).divergenceStatus).toBe("PENDENTE");
    // a equipe consegue VER as pendentes
    sessao.level = "ATENDENTE";
    const lista = await rota.GET();
    expect(lista.status).toBe(200);
    sessao.level = "ADMIN";
    expect((await post({ closingId: f.id, decisao: "AJUSTAR" })).status).toBe(400);
    const ok = await post({ closingId: f.id, decisao: "AJUSTAR", total: "47,00", nota: "Conferido" });
    expect(ok.status).toBe(200);
    expect((await prisma.motoboyClosing.findUniqueOrThrow({ where: { id: f.id } })).divergenceStatus).toBe("AJUSTADA");
  });

  it("extrato da maquininha anexado depois: a equipe só anexa se ainda não existe; trocar é da Administração", async () => {
    const c = await cenario();
    const f = await fechar(c, 4400);
    sessao.userId = c.adm.id;
    const rota = await import("../app/api/delivery/fechamento/[id]/extrato/route");
    const post = async (evidenceId: string) => {
      const res: Response = await rota.POST(new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cardTotal: "100,00", evidenceId }) }), { params: { id: f.id } });
      return res.status;
    };
    sessao.level = "ATENDENTE";
    // a foto tem que ser de quem enviou: aqui o usuário da sessão é o diretor
    expect(await post(await foto(c.adm.id, "EXTRATO_MAQUININHA"))).toBe(200);
    expect(await post(await foto(c.adm.id, "EXTRATO_MAQUININHA"))).toBe(403); // já tem extrato: atendente não troca
    sessao.level = "ADMIN";
    expect(await post(await foto(c.adm.id, "EXTRATO_MAQUININHA"))).toBe(200);
    void anexarExtratoMaquininha;
  });
});
