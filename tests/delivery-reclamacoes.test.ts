import { beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarMotoboy } from "../lib/delivery-cadastros";
import { fecharCaixa, saldoDoCaixa } from "../lib/delivery-caixa";
import { apagarExpedienteDeTeste, encerrarExpediente, fecharMotoboy, resumoGeral } from "../lib/delivery-fechamento";
import { cancelarReclamacao, reclamacoesDoPeriodo, registrarReclamacao, responderReclamacao } from "../lib/delivery-reclamacoes";
import { criarSolicitacao, resolverSolicitacao } from "../lib/delivery-solicitacoes";
import { checklistDoDia } from "../lib/delivery-checklist";
import { listarFotos } from "../lib/delivery-fotos";
import { dataDoExpediente } from "../lib/delivery-date";
import { docAnalisePeriodo, docFechamentoDia } from "../lib/exportacao-relatorios";
import { idsDeFotos, prepararFotos } from "../lib/exportacao-fotos";
import { paraExcel, paraPdf, paraTexto } from "../lib/exportacao";
import { analisarErros, analisarPeriodo } from "../lib/delivery-analises";

let n = 0;
const bytes = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`rec-${++n}-${Math.random()}`)]);

async function cenario() {
  const u = await criarDiretor();
  const hoje = dataDoExpediente();
  const foto = async (kind: any) => (await salvarEvidencia(prisma, { kind, data: bytes(), uploadedById: u.id })).id;
  const shift = await abrirExpediente(prisma, { userId: u.id, businessDate: hoje, openingCashCents: 5000, evidenceId: await foto("CAIXA_ABERTURA"), motoboyIds: [] });
  return { u, hoje, shift, foto };
}
const nova = async (c: Awaited<ReturnType<typeof cenario>>, over: Record<string, unknown> = {}) =>
  registrarReclamacao(prisma, { userId: c.u.id, shiftId: c.shift.id, type: "CORPO_ESTRANHO", description: "Cliente achou um cabelo no cookie", customerName: "Maria", orderNumber: "3085", evidenceId: await c.foto("RECLAMACAO"), ...over } as any);

describe("reclamações do dia (com print da conversa)", () => {
  beforeEach(resetDb);

  it("exige tipo, descrição e o print da conversa (foto do tipo certo, só uma vez)", async () => {
    const c = await cenario();
    await expect(nova(c, { evidenceId: null })).rejects.toMatchObject({ codigo: "FOTO_OBRIGATORIA" });
    await expect(nova(c, { type: "XYZ" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(nova(c, { description: "oi" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(nova(c, { evidenceId: await c.foto("COMANDA") })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
    const ev = await c.foto("RECLAMACAO");
    await nova(c, { evidenceId: ev });
    await expect(nova(c, { evidenceId: ev })).rejects.toMatchObject({ codigo: "FOTO_INVALIDA" });
  });

  it("resposta do fim do dia: as duas perguntas são obrigatórias; não solucionado ou chateado exige explicação", async () => {
    const c = await cenario();
    const rec = await nova(c);
    await expect(responderReclamacao(prisma, { userId: c.u.id, id: rec.id, resolution: "", customerMood: "TRANQUILO" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(responderReclamacao(prisma, { userId: c.u.id, id: rec.id, resolution: "SOLUCIONADO", customerMood: "" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    await expect(responderReclamacao(prisma, { userId: c.u.id, id: rec.id, resolution: "SOLUCIONADO", customerMood: "CHATEADO" })).rejects.toMatchObject({ codigo: "DADOS_INCOMPLETOS" });
    const ok = await responderReclamacao(prisma, { userId: c.u.id, id: rec.id, resolution: "SOLUCIONADO", customerMood: "CHATEADO", note: "Mandamos outro pedido, mas ela ficou chateada" });
    expect(ok).toMatchObject({ resolution: "SOLUCIONADO", customerMood: "CHATEADO" });
    // pode corrigir a resposta enquanto o dia está aberto
    const tranq = await responderReclamacao(prisma, { userId: c.u.id, id: rec.id, resolution: "SOLUCIONADO", customerMood: "TRANQUILO" });
    expect(tranq.customerMood).toBe("TRANQUILO");
  });

  it("reclamação sem resposta trava o encerramento; respondida libera; checklist acompanha", async () => {
    const c = await cenario();
    const rec = await nova(c);
    const { esperadoCents } = await saldoDoCaixa(prisma, c.shift.id);
    await fecharCaixa(prisma, { userId: c.u.id, shiftId: c.shift.id, countedCents: esperadoCents, evidenceId: await c.foto("CAIXA_FECHAMENTO") });
    await expect(encerrarExpediente(prisma, { userId: c.u.id, shiftId: c.shift.id })).rejects.toMatchObject({ codigo: "PENDENCIAS_NO_ENCERRAMENTO" });
    expect((await checklistDoDia(prisma, { admin: false, hoje: c.hoje })).itens.find((i) => i.id === "reclamacoes")!.estado).toBe("pendente");
    await responderReclamacao(prisma, { userId: c.u.id, id: rec.id, resolution: "NAO_SOLUCIONADO", customerMood: "CHATEADO", note: "Cliente não aceitou a troca" });
    expect((await checklistDoDia(prisma, { admin: false, hoje: c.hoje })).itens.find((i) => i.id === "reclamacoes")!.estado).toBe("atencao");
    expect((await encerrarExpediente(prisma, { userId: c.u.id, shiftId: c.shift.id })).status).toBe("FECHADO");
    // dia encerrado: não registra nem altera
    await expect(nova(c)).rejects.toMatchObject({ codigo: "EXPEDIENTE_FECHADO" });
    await expect(responderReclamacao(prisma, { userId: c.u.id, id: rec.id, resolution: "SOLUCIONADO", customerMood: "TRANQUILO" })).rejects.toMatchObject({ codigo: "EXPEDIENTE_FECHADO" });
  });

  it("o relatório do dia (mensagem, PDF e Excel) traz a reclamação, a situação e o print", async () => {
    const c = await cenario();
    const rec = await nova(c);
    await responderReclamacao(prisma, { userId: c.u.id, id: rec.id, resolution: "SOLUCIONADO", customerMood: "TRANQUILO" });
    const nova2 = await nova(c, { type: "PRODUTO_ERRADO", description: "Veio cookie de outro sabor", customerName: "João", orderNumber: null });
    void nova2;
    const doc = docFechamentoDia(await resumoGeral(prisma, c.shift.id), c.hoje.toISOString().slice(0, 10));
    const t = paraTexto(doc, { baseUrl: "https://exemplo.test" });
    expect(t).toContain("*Reclamações (2)*");
    expect(t).toContain("Cabelo ou corpo estranho");
    expect(t).toContain("Solucionado · Cliente ficou tranquilo");
    expect(t).toContain("SEM RESPOSTA ainda");
    expect(t).toContain(`/api/delivery/evidence/${rec.evidenceId}`);
    const img = await sharp({ create: { width: 600, height: 900, channels: 3, background: "#336699" } }).jpeg().toBuffer();
    const fotos = await prepararFotos(idsDeFotos(doc), async () => img);
    expect(fotos.size).toBe(2);
    expect(Buffer.from((await paraPdf(doc, fotos)).slice(0, 4)).toString()).toBe("%PDF");
    expect((await paraExcel(doc, fotos)).length).toBeGreaterThan(3000);

    const periodo = docAnalisePeriodo(await analisarPeriodo(prisma, c.hoje, c.hoje), await analisarErros(prisma, c.hoje, c.hoje), await reclamacoesDoPeriodo(prisma, c.hoje, c.hoje));
    expect(paraTexto(periodo)).toContain("*Reclamações (2)*");
  });

  it("galeria de fotos marca reclamação sem resposta / não solucionada / cliente chateado como atenção", async () => {
    const c = await cenario();
    const a = await nova(c);
    const b = await nova(c, { description: "Pedido veio frio e atrasado" });
    await responderReclamacao(prisma, { userId: c.u.id, id: b.id, resolution: "SOLUCIONADO", customerMood: "TRANQUILO" });
    const f = await listarFotos(prisma, { de: c.hoje.toISOString().slice(0, 10), ate: c.hoje.toISOString().slice(0, 10) });
    const fa = f.itens.find((i) => i.id === a.evidenceId)!, fb = f.itens.find((i) => i.id === b.evidenceId)!;
    expect(fa.grupo).toBe("RECLAMACOES");
    expect(fa.atencao).toBe(true);
    expect(fa.flags[0].texto).toContain("sem resposta");
    expect(fb.atencao).toBe(false);
  });

  it("equipe pede correção; Administração aprova e a reclamação fica cancelada (guardada); apagar o dia leva tudo junto", async () => {
    const c = await cenario();
    const rec = await nova(c);
    const s = await criarSolicitacao(prisma, { userId: c.u.id, kind: "CANCELAR_RECLAMACAO", targetId: rec.id, message: "Registrei duas vezes por engano" });
    expect(s.summary).toContain("Maria");
    await resolverSolicitacao(prisma, { adminId: c.u.id, id: s.id, decisao: "APROVAR" });
    expect((await prisma.complaint.findUniqueOrThrow({ where: { id: rec.id } })).status).toBe("CANCELADO");
    await expect(cancelarReclamacao(prisma, { userId: c.u.id, id: rec.id, reason: "de novo" })).rejects.toMatchObject({ codigo: "JA_CANCELADO" });
    // canceladas não entram nos relatórios
    expect(paraTexto(docFechamentoDia(await resumoGeral(prisma, c.shift.id), "2026-12-02"))).not.toContain("Reclamações");

    await nova(c);
    const cont = await apagarExpedienteDeTeste(prisma, { userId: c.u.id, shiftId: c.shift.id, confirmacao: "APAGAR" });
    expect(cont.reclamacoes).toBe(2);
    expect(await prisma.complaint.count()).toBe(0);
    expect(await prisma.evidence.count()).toBe(0);
  });
});
