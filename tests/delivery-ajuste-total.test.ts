import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { registrarPedido } from "../lib/delivery-pedidos";
import { relatorioMotoboy, relatorioTodosMotoboys } from "../lib/delivery-relatorio-motoboy";
import { analisarPeriodo } from "../lib/delivery-analises";
import { saldoDoPeriodo, periodoDoCiclo } from "../lib/delivery-pagamentos";
import { definirTotalDoDia, removerAjusteDoDia } from "../lib/delivery-ajuste-total";
import { docRelatorioMotoboy } from "../lib/exportacao-relatorios";
import { operacaoDeHoje } from "../lib/delivery-operacao";
import { dataDoExpediente } from "../lib/delivery-date";
import { fecharMotoboy } from "../lib/delivery-fechamento";

// O nível vem da sessão/banco em produção; aqui fixamos pra provar que o SERVIDOR recusa quem não é a Administração.
const sessao = vi.hoisted(() => ({ level: "ADMIN" as "ADMIN" | "RESPONSAVEL" | "ATENDENTE" | null, userId: "u-teste" }));
vi.mock("@/lib/session", async (orig) => {
  const real = await orig<typeof import("../lib/session")>();
  return { ...real, requireDelivery: async () => (sessao.level ? { session: { user: { id: sessao.userId, role: "FUNCIONARIO" } }, level: sessao.level, error: null } : { session: null, level: null, error: "ACESSO_NAO_AUTORIZADO" as const }) };
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const foto = async (u: string, kind: any = "COMANDA") => (await salvarEvidencia(prisma, { kind, data: JPEG, uploadedById: u })).id;

describe("Administração muda o total do motoboy no dia", () => {
  beforeEach(resetDb);

  async function cenario() {
    const adm = await criarDiretor();
    const ze = await criarMotoboy(prisma, adm.id, { fullName: "Zé", modality: "FIXO" });
    const farol = await criarBairro(prisma, adm.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
    const hoje = dataDoExpediente();
    const shift = await abrirExpediente(prisma, { userId: adm.id, businessDate: hoje, openingCashCents: 0, evidenceId: await foto(adm.id, "CAIXA_ABERTURA"), motoboyIds: [ze.id] });
    for (const n of ["1", "2", "3"]) {
      await registrarPedido(prisma, { userId: adm.id, shiftId: shift.id, motoboyId: ze.id, neighborhoodId: farol.id, source: "IFOOD", evidenceId: await foto(adm.id), orderNumber: n, ifoodFeeCents: 1000 } as any);
    }
    return { adm, ze, shift, hoje }; // 3 × R$ 8 = R$ 24 + ajuda de combustível R$ 20 = R$ 44 calculados
  }

  it("define o total: relatório, análises e saldo de pagamento passam a usar o valor novo; o cálculo do sistema continua visível", async () => {
    const c = await cenario();
    const antes = await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: c.hoje, ate: c.hoje, comPagamentos: false });
    expect(antes.totais.totalCents).toBe(4400);
    expect(antes.dias[0].ajusteAdm).toBeNull();

    const r = await prisma.$transaction((tx) => definirTotalDoDia(tx, { userId: c.adm.id, data: c.hoje, motoboyId: c.ze.id, totalCents: 5000, motivo: "Combinado com o motoboy" }));
    expect(r).toMatchObject({ baseCents: 4400, deltaCents: 600, finalCents: 5000 });

    const rel = await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: c.hoje, ate: c.hoje, comPagamentos: false });
    expect(rel.totais.totalCents).toBe(5000);
    expect(rel.totais.ajusteAdmCents).toBe(600);
    expect(rel.dias[0].totalDiaCents).toBe(5000);
    expect(rel.dias[0].totalBaseCents).toBe(4400);
    expect(rel.dias[0].ajusteAdm).toMatchObject({ deltaCents: 600, finalCents: 5000, motivo: "Combinado com o motoboy" });

    const an = await analisarPeriodo(prisma, c.hoje, c.hoje);
    expect(an.motoboys[0]).toMatchObject({ ajusteAdmCents: 600, totalCents: 5000 });
    expect(an.totais.totalCents).toBe(5000);
    expect(an.porDia[0].totalCents).toBe(5000);

    const { de, ate } = periodoDoCiclo("SEMANA", c.hoje);
    expect((await saldoDoPeriodo(prisma, c.ze.id, de, ate)).ganhoCents).toBe(5000); // o que ele tem a receber

    const todos = await relatorioTodosMotoboys(prisma, { de: c.hoje, ate: c.hoje, comPagamentos: false });
    expect(todos.totais.totalCents).toBe(5000);

    const op = (await operacaoDeHoje(prisma, c.hoje)) as any;
    expect(op.motoboys[0]).toMatchObject({ totalBaseCents: 4400, ajusteAdmCents: 600, totalCents: 5000 });

    // o documento (PDF/WhatsApp/Excel) mostra o ajuste e o motivo
    const doc = docRelatorioMotoboy(rel);
    expect(doc.secoes.some((s) => s.titulo === "Dias com valor ajustado pela Administração")).toBe(true);
  });

  it("pode ser reduzido, mudado de novo (continua um só registro) e histórico guarda cada mudança", async () => {
    const c = await cenario();
    const dar = (total: number, motivo: string) => prisma.$transaction((tx) => definirTotalDoDia(tx, { userId: c.adm.id, data: c.hoje, motoboyId: c.ze.id, totalCents: total, motivo }));
    await dar(3000, "Faltou uma entrega");
    expect((await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: c.hoje, ate: c.hoje, comPagamentos: false })).totais.totalCents).toBe(3000);
    await dar(4000, "Corrigi de novo");
    expect(await prisma.motoboyDayAdjustment.count()).toBe(1);
    expect((await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: c.hoje, ate: c.hoje, comPagamentos: false })).totais.totalCents).toBe(4000);
    const logs = await prisma.auditLog.findMany({ where: { action: "MOTOBOY_DAY_TOTAL_ADJUSTED" }, orderBy: { createdAt: "asc" } });
    expect(logs).toHaveLength(2);
    expect((logs[1].metadata as any).anteriorFinalCents).toBe(3000);
    expect((logs[1].metadata as any).motivo).toBe("Corrigi de novo");
  });

  it("voltar ao calculado remove o ajuste (e fica no histórico); digitar o mesmo valor do sistema também", async () => {
    const c = await cenario();
    await prisma.$transaction((tx) => definirTotalDoDia(tx, { userId: c.adm.id, data: c.hoje, motoboyId: c.ze.id, totalCents: 9000, motivo: "Bônus" }));
    await prisma.$transaction((tx) => removerAjusteDoDia(tx, { userId: c.adm.id, data: c.hoje, motoboyId: c.ze.id, motivo: "Voltou" }));
    expect(await prisma.motoboyDayAdjustment.count()).toBe(0);
    expect((await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: c.hoje, ate: c.hoje, comPagamentos: false })).totais.totalCents).toBe(4400);
    expect(await prisma.auditLog.count({ where: { action: "MOTOBOY_DAY_TOTAL_RESET" } })).toBe(1);

    await prisma.$transaction((tx) => definirTotalDoDia(tx, { userId: c.adm.id, data: c.hoje, motoboyId: c.ze.id, totalCents: 8000, motivo: "Teste" }));
    const igual = await prisma.$transaction((tx) => definirTotalDoDia(tx, { userId: c.adm.id, data: c.hoje, motoboyId: c.ze.id, totalCents: 4400, motivo: "Igual ao sistema" }));
    expect(igual.deltaCents).toBe(0);
    expect(await prisma.motoboyDayAdjustment.count()).toBe(0);
    await expect(prisma.$transaction((tx) => removerAjusteDoDia(tx, { userId: c.adm.id, data: c.hoje, motoboyId: c.ze.id, motivo: "x" }))).rejects.toThrow("não tem valor ajustado");
  });

  it("exige motivo, rejeita valor negativo, dia sem expediente e motoboy inexistente", async () => {
    const c = await cenario();
    const dar = (over: Record<string, unknown>) =>
      prisma.$transaction((tx) => definirTotalDoDia(tx, { userId: c.adm.id, data: c.hoje, motoboyId: c.ze.id, totalCents: 5000, motivo: "ok motivo", ...over } as any));
    await expect(dar({ motivo: "" })).rejects.toThrow("motivo");
    await expect(dar({ motivo: "ab" })).rejects.toThrow("motivo");
    await expect(dar({ totalCents: -1 })).rejects.toThrow("negativo");
    await expect(dar({ data: new Date(Date.UTC(2020, 0, 1)) })).rejects.toThrow("expediente");
    await expect(dar({ motoboyId: "nao-existe" })).rejects.toThrow("inexistente");
    expect(await prisma.motoboyDayAdjustment.count()).toBe(0);
  });

  it("divergência do fechamento considera o ajuste", async () => {
    const c = await cenario();
    // motoboy informa R$ 50,00; o sistema calculou R$ 44,00 → divergência de R$ 6,00 a mais
    const f = await fecharMotoboy(prisma, { userId: c.adm.id, shiftId: c.shift.id, motoboyId: c.ze.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 5000, divergenceReason: "Disse que fez mais uma entrega" });
    expect(f.divergenceCents).toBe(600);
    let rel = await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: c.hoje, ate: c.hoje, comPagamentos: false });
    expect(rel.dias[0].fechamento!.divergenciaCents).toBe(600);
    expect(rel.totais.diasComDivergencia).toBe(1);
    // a Direção aceita o valor informado: o total do dia vira R$ 50,00 e a divergência some
    await prisma.$transaction((tx) => definirTotalDoDia(tx, { userId: c.adm.id, data: c.hoje, motoboyId: c.ze.id, totalCents: 5000, motivo: "Aceito o que o motoboy informou" }));
    rel = await relatorioMotoboy(prisma, { motoboyId: c.ze.id, de: c.hoje, ate: c.hoje, comPagamentos: false });
    expect(rel.dias[0].fechamento!.divergenciaCents).toBe(0);
    expect(rel.totais.diasComDivergencia).toBe(0);
    expect(rel.totais.totalCents).toBe(5000);
  });

  it("a rota só aceita a Administração; responsável, equipe e quem não entrou levam recusa e nada muda", async () => {
    const c = await cenario();
    sessao.userId = c.adm.id;
    const rota = await import("../app/api/delivery/ajuste-total/route");
    const chamar = async (metodo: "POST" | "DELETE", corpo: unknown) => {
      const res: Response = await rota[metodo](new Request("http://localhost/api/delivery/ajuste-total", { method: metodo, headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) }));
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    const corpo = { motoboyId: c.ze.id, data: c.hoje.toISOString().slice(0, 10), total: "50,00", motivo: "Combinado" };

    for (const nivel of ["RESPONSAVEL", "ATENDENTE", null] as const) {
      sessao.level = nivel;
      expect([401, 403]).toContain((await chamar("POST", corpo)).status);
      expect([401, 403]).toContain((await chamar("DELETE", { motoboyId: c.ze.id, data: corpo.data })).status);
    }
    expect(await prisma.motoboyDayAdjustment.count()).toBe(0);

    sessao.level = "ADMIN";
    expect((await chamar("POST", { ...corpo, motivo: "" })).status).toBe(400); // motivo obrigatório
    expect((await chamar("POST", { ...corpo, total: "abc" })).status).toBe(400);
    const ok = await chamar("POST", corpo);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ baseCents: 4400, deltaCents: 600, finalCents: 5000 });
    expect((await chamar("DELETE", { motoboyId: c.ze.id, data: corpo.data, motivo: "Voltar" })).status).toBe(200);
    expect(await prisma.motoboyDayAdjustment.count()).toBe(0);
  });
});
