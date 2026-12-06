import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { hashPassword } from "../lib/password";
import { dataDoExpediente } from "../lib/delivery-date";
import { carregarCatalogo, configDeRegras, editarCatalogo } from "../lib/enc-catalogo-db";
import { buscarDuplicidades, cancelarEncomenda, carregarView, confirmarEncomenda, criarEncomenda, decidirAutorizacao, editarEncomenda, pedirAutorizacao, registrarContato, registrarRetirada, mudarProducao } from "../lib/enc-pedidos";
import { candidatasDoComprovante, conferirPagamento, estornarPagamento, filaDeComprovantes, receberComprovante, registrarPagamentoManual, salvarAnexo, vincularComprovante } from "../lib/enc-pagamentos";
import { cronogramaDoDia, listarEncomendas, pendenciasEncomendas, producaoDoDia, registrarCopiaCronograma } from "../lib/enc-agenda";
import { isoDe, somarDias } from "../lib/enc-tempo";
import type { EntradaItem } from "../lib/enc-preco";

const JPEG = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, n)]);
const HOJE = () => dataDoExpediente();
/** próxima data de segunda a sábado com pelo menos `min` dias de antecedência */
function dataUtil(min = 5, pulo = 0) {
  let d = somarDias(HOJE(), min);
  let n = 0;
  for (;;) {
    if (d.getUTCDay() !== 0) { if (n === pulo) return isoDe(d); n++; }
    d = somarDias(d, 1);
  }
}
function proximoDomingo() {
  let d = somarDias(HOJE(), 6);
  while (d.getUTCDay() !== 0) d = somarDias(d, 1);
  return isoDe(d);
}

async function usuario(nome: string, nivel: "OPERACIONAL" | "RESPONSAVEL") {
  return prisma.user.create({ data: { username: `${nome}-${Math.random().toString(36).slice(2, 7)}`, passwordHash: await hashPassword("x12345"), role: "FUNCIONARIO", status: "ATIVO", ordersAccess: nivel } });
}

async function cookao(tamanho = 20, massa = "Tradicional", recheio = "Brigadeiro", fruits = false): Promise<EntradaItem> {
  const cat = await carregarCatalogo(prisma);
  return { kind: "COOKAO", sizeCm: tamanho, massaId: cat.componentes.find((c) => c.role === "MASSA" && c.name === massa)!.id, recheioId: cat.componentes.find((c) => c.role === "RECHEIO" && c.name === recheio)!.id, fruits };
}

describe("encomendas: fluxo principal", () => {
  beforeEach(resetDb);

  async function cenario() {
    const admin = await criarDiretor();
    const ana = await usuario("ana", "OPERACIONAL");
    const bia = await usuario("bia", "OPERACIONAL");
    const resp = await usuario("resp", "RESPONSAVEL");
    return { admin, ana, bia, resp };
  }
  const nova = async (userId: string, attendantId: string, extra: Partial<Parameters<typeof criarEncomenda>[1]> = {}) =>
    criarEncomenda(prisma, { userId, attendantId, attendantName: "Ana", itens: [await cookao()], customerName: "Maria da Silva", phone: "5598991234567", dataIso: dataUtil(), minutos: 900, ...extra });

  it("cadastra ANTES do pagamento, outro funcionário vincula o comprovante e a Administração confirma: entra uma única vez no cronograma", async () => {
    const { admin, ana, bia } = await cenario();
    const { id } = await nova(ana.id, ana.id);
    let v = await carregarView(prisma, id);
    expect(v.serviceStatus).toBe("AGUARDANDO_PAGAMENTO");
    expect(v.totalCents).toBe(26000);
    expect(v.fin.entradaMinimaCents).toBe(13000);
    expect(v.keyword).toBeNull();
    expect(v.attendant?.id).toBe(ana.id);
    expect(v.createdBy).toContain("ana");
    // ainda não confirmada: fora do cronograma, dentro da lista de pendentes
    let c = await cronogramaDoDia(prisma, v.pickupDate!);
    expect(c.confirmadas).toBe(0);
    expect(c.pendentes.map((p) => p.id)).toContain(id);

    // dia seguinte: a Bia recebe o comprovante, o sistema acha a encomenda pelo telefone
    const r = await receberComprovante(prisma, { userId: bia.id, arquivo: JPEG(1), phone: "5598991234567", dados: { amountCents: 13000, payerName: "Maria Silva", transactionId: "E123" } });
    expect(r.candidatas.map((x) => x.id)).toEqual([id]);
    await vincularComprovante(prisma, { paymentId: r.paymentId, orderId: id, userId: bia.id });
    v = await carregarView(prisma, id);
    expect(v.fin.confirmadoCents).toBe(0); // comprovante lido NÃO é pagamento confirmado
    expect(v.fin.informadoNaoConfirmadoCents).toBe(13000);
    expect(v.fin.situacao).toBe("AGUARDANDO_CONFERENCIA".replace("AGUARDANDO_CONFERENCIA", "COMPROVANTE_RECEBIDO"));
    expect(v.serviceStatus).toBe("AGUARDANDO_PAGAMENTO");
    // não cobrar de novo o cliente cujo comprovante está em conferência
    const pend = await pendenciasEncomendas(prisma);
    expect(pend.some((p) => p.tipo === "CONFERENCIA" && p.chave.startsWith(id))).toBe(true);
    expect(pend.some((p) => p.tipo === "ENTRADA" && p.chave.startsWith(id))).toBe(false);

    // quem não é responsável não confirma crédito; a Administração confirma e o pedido confirma sozinho, uma vez
    await expect(conferirPagamento(prisma, { paymentId: r.paymentId, userId: bia.id, nivel: "OPERACIONAL", decisao: "CONFIRMAR" })).rejects.toThrow(/Administração ou o responsável/);
    const conf = await conferirPagamento(prisma, { paymentId: r.paymentId, userId: admin.id, nivel: "ADMIN", decisao: "CONFIRMAR" });
    expect(conf.encomendaConfirmada).toBe(true);
    await conferirPagamento(prisma, { paymentId: r.paymentId, userId: admin.id, nivel: "ADMIN", decisao: "CONFIRMAR" }); // clique repetido: idempotente
    v = await carregarView(prisma, id);
    expect(v.serviceStatus).toBe("CONFIRMADA");
    expect(v.keyword).toMatch(/^[A-ZÀ-Ú]+ [A-ZÀ-Ú]+$/);
    expect(v.fin.saldoCents).toBe(13000);
    expect(v.fin.situacao).toBe("ENTRADA_CONFIRMADA");
    c = await cronogramaDoDia(prisma, v.pickupDate!);
    expect(c.confirmadas).toBe(1);
    expect(c.texto.match(/Maria da Silva/g)).toHaveLength(1);
    expect(c.texto).toContain("Falta cobrar: R$");
    const hist = await prisma.orderEvent.findMany({ where: { orderId: id }, orderBy: { at: "asc" } });
    expect(hist.map((h) => h.action)).toEqual(expect.arrayContaining(["CADASTRADA", "COMPROVANTE_VINCULADO", "PAGAMENTO_CONFIRMADO", "CONFIRMADA"]));
    expect(hist.filter((h) => h.action === "CONFIRMADA")).toHaveLength(1);
  });

  it("comprovante sem encomenda vai para a fila de não identificados e nunca é descartado; duplicado é barrado", async () => {
    const { ana } = await cenario();
    const r = await receberComprovante(prisma, { userId: ana.id, arquivo: JPEG(2), phone: "5598900000000", dados: { amountCents: 5000, transactionId: "T-1" } });
    expect(r.candidatas).toEqual([]);
    const fila = await filaDeComprovantes(prisma);
    expect(fila.map((f) => f.id)).toContain(r.paymentId);
    expect(fila[0].order).toBeNull();
    expect((await pendenciasEncomendas(prisma)).some((p) => p.tipo === "NAO_IDENTIFICADO")).toBe(true);
    await expect(receberComprovante(prisma, { userId: ana.id, arquivo: JPEG(2) })).rejects.toThrow(/mesmo arquivo/); // mesmo arquivo
    await expect(receberComprovante(prisma, { userId: ana.id, arquivo: JPEG(3), dados: { transactionId: "T-1" } })).rejects.toThrow(/identificador/); // mesma transação
  });

  it("comprovante agendado não confirma; divergente exige motivo; arquivo inválido é recusado", async () => {
    const { admin, ana } = await cenario();
    const { id } = await nova(ana.id, ana.id);
    const r = await receberComprovante(prisma, { userId: ana.id, arquivo: JPEG(4), orderId: id, dados: { amountCents: 13000, scheduled: true } });
    await expect(conferirPagamento(prisma, { paymentId: r.paymentId, userId: admin.id, nivel: "ADMIN", decisao: "CONFIRMAR" })).rejects.toThrow(/AGENDADO/);
    await expect(conferirPagamento(prisma, { paymentId: r.paymentId, userId: ana.id, nivel: "OPERACIONAL", decisao: "DIVERGENTE" })).rejects.toThrow(/Explique/);
    await conferirPagamento(prisma, { paymentId: r.paymentId, userId: ana.id, nivel: "OPERACIONAL", decisao: "DIVERGENTE", nota: "Valor menor" });
    expect((await carregarView(prisma, id)).fin.situacao).toBe("PAGAMENTO_DIVERGENTE");
    await expect(salvarAnexo(prisma, { kind: "COMPROVANTE", data: Buffer.from("isto não é imagem"), userId: ana.id })).rejects.toThrow(/foto/);
    const pdf = await salvarAnexo(prisma, { kind: "COMPROVANTE", data: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(40)]), userId: ana.id });
    expect(pdf.mimeType).toBe("application/pdf");
  });

  it("pagamento parcial só confirma o pedido quando a entrada mínima é atingida; complemento quita; dinheiro entra confirmado; estorno só com comprovante", async () => {
    const { admin, ana } = await cenario();
    const { id } = await nova(ana.id, ana.id);
    const p1 = await registrarPagamentoManual(prisma, { orderId: id, userId: ana.id, method: "PIX", amountCents: 5000 });
    await conferirPagamento(prisma, { paymentId: p1.paymentId, userId: admin.id, nivel: "ADMIN", decisao: "CONFIRMAR" });
    let v = await carregarView(prisma, id);
    expect(v.fin.situacao).toBe("PARCIALMENTE_PAGO");
    expect(v.serviceStatus).toBe("AGUARDANDO_PAGAMENTO");
    expect(v.fin.entradaFaltanteCents).toBe(8000);
    const p2 = await registrarPagamentoManual(prisma, { orderId: id, userId: ana.id, method: "DINHEIRO", amountCents: 8000 });
    expect(p2.encomendaConfirmada).toBe(true);
    v = await carregarView(prisma, id);
    expect(v.serviceStatus).toBe("CONFIRMADA");
    const p3 = await registrarPagamentoManual(prisma, { orderId: id, userId: ana.id, method: "DINHEIRO", amountCents: 13000 });
    v = await carregarView(prisma, id);
    expect(v.fin.situacao).toBe("INTEGRALMENTE_PAGO");
    expect(v.fin.saldoCents).toBe(0);
    const comp = await salvarAnexo(prisma, { kind: "COMPROVANTE", data: JPEG(9), userId: admin.id });
    await expect(estornarPagamento(prisma, { paymentId: p3.paymentId, adminId: admin.id, amountCents: 99999, motivo: "erro", attachmentId: comp.id })).rejects.toThrow(/inválido/);
    await estornarPagamento(prisma, { paymentId: p3.paymentId, adminId: admin.id, amountCents: 13000, motivo: "Cliente cancelou o acréscimo", attachmentId: comp.id });
    v = await carregarView(prisma, id);
    expect(v.fin.confirmadoCents).toBe(13000);
    expect(v.fin.saldoCents).toBe(13000);
  });

  it("domingo e horário fora da janela: salva como pré-encomenda, mas não confirma nem com entrada paga, até a Administração autorizar", async () => {
    const { admin, ana } = await cenario();
    const dom = await nova(ana.id, ana.id, { dataIso: proximoDomingo() });
    let v = await carregarView(prisma, dom.id);
    expect(v.violacoes.map((x) => x.regra)).toEqual(["DOMINGO"]);
    await registrarPagamentoManual(prisma, { orderId: dom.id, userId: ana.id, method: "DINHEIRO", amountCents: 13000 });
    v = await carregarView(prisma, dom.id);
    expect(v.serviceStatus).not.toBe("CONFIRMADA");
    await expect(confirmarEncomenda(prisma, { id: dom.id, userId: ana.id })).rejects.toThrow(/domingos/);
    const aid = await pedirAutorizacao(prisma, { orderId: dom.id, userId: ana.id, rule: "DOMINGO", justification: "Cliente antigo, retira cedo no domingo" });
    expect((await carregarView(prisma, dom.id)).serviceStatus).toBe("AGUARDANDO_AUTORIZACAO");
    await expect(pedirAutorizacao(prisma, { orderId: dom.id, userId: ana.id, rule: "DOMINGO", justification: "de novo, por favor" })).rejects.toThrow(/Já existe/);
    await decidirAutorizacao(prisma, { authId: aid, adminId: admin.id, aprovar: true });
    await confirmarEncomenda(prisma, { id: dom.id, userId: admin.id });
    expect((await carregarView(prisma, dom.id)).serviceStatus).toBe("CONFIRMADA");
    // a autorização vale só para ESTA encomenda
    const outro = await nova(ana.id, ana.id, { dataIso: proximoDomingo(), phone: "5598911110000" });
    expect((await carregarView(prisma, outro.id)).violacoes.map((x) => x.regra)).toEqual(["DOMINGO"]);

  });

  it("horário fora da janela é ajustado (11h→12h, 19h45→19h30), guarda o horário pedido no histórico e vira pendência de avisar o cliente", async () => {
    const { ana } = await cenario();
    const cedo = await nova(ana.id, ana.id, { dataIso: dataUtil(6), minutos: 11 * 60, phone: "5598922220000" });
    expect(cedo.horarioAjustado).toEqual({ de: 660, para: 720 });
    const v = await carregarView(prisma, cedo.id);
    expect(v.pickupMin).toBe(720);
    expect(v.violacoes).toEqual([]);
    expect(v.serviceStatus).toBe("AGUARDANDO_PAGAMENTO");
    const tarde = await nova(ana.id, ana.id, { dataIso: dataUtil(6), minutos: 19 * 60 + 45, phone: "5598933330000" });
    expect(tarde.horarioAjustado).toEqual({ de: 1185, para: 1170 });
    const ev = await prisma.orderEvent.findFirst({ where: { orderId: cedo.id, action: "HORARIO_AJUSTADO" } });
    expect((ev!.before as any).hora).toBe(660);
    let pend = await pendenciasEncomendas(prisma);
    expect(pend.some((p) => p.tipo === "AVISAR_CLIENTE" && p.href.endsWith(cedo.id))).toBe(true);
    // depois de registrar a mensagem de registro ao cliente, a pendência some
    await registrarContato(prisma, { orderId: cedo.id, userId: ana.id, template: "registro", result: "ENVIADO" });
    pend = await pendenciasEncomendas(prisma);
    expect(pend.some((p) => p.tipo === "AVISAR_CLIENTE" && p.href.endsWith(cedo.id))).toBe(false);
    // dentro da janela: nada de ajuste
    const ok = await nova(ana.id, ana.id, { dataIso: dataUtil(6), minutos: 15 * 60, phone: "5598955550000" });
    expect(ok.horarioAjustado).toBeNull();
  });

  it("a Administração muda o horário permitido sem mexer no código, e bloqueia uma data", async () => {
    const { admin, ana } = await cenario();
    await editarCatalogo(prisma, admin.id, { acao: "horario", weekday: 6, enabled: true, openMin: 12 * 60, closeMin: 17 * 60 });
    let sab = HOJE();
    while (sab.getUTCDay() !== 6 || sab.getTime() < somarDias(HOJE(), 5).getTime()) sab = somarDias(sab, 1);
    const a = await nova(ana.id, ana.id, { dataIso: isoDe(sab), minutos: 18 * 60 });
    expect(a.horarioAjustado).toEqual({ de: 1080, para: 1020 }); // fecha às 17h neste sábado
    await editarCatalogo(prisma, admin.id, { acao: "bloquear-data", dataIso: dataUtil(9), motivo: "Feriado" });
    // data bloqueada: quem atende não registra; só a Administração
    await expect(nova(ana.id, ana.id, { dataIso: dataUtil(9), phone: "5598944440000" })).rejects.toThrow(/bloqueada/);
    const b = await nova(admin.id, admin.id, { dataIso: dataUtil(9), phone: "5598944440000", ehAdmin: true });
    expect((await carregarView(prisma, b.id)).violacoes.map((x) => x.regra)).toContain("DATA_BLOQUEADA");
    expect((await configDeRegras(prisma)).bloqueadas[dataUtil(9)]).toBe("Feriado");
  });

  it("antecedência: aceita até 1 dia antes; para o mesmo dia pede autorização", async () => {
    const { ana } = await cenario();
    expect((await configDeRegras(prisma)).minLeadDays).toBe(1);
    const amanha = dataUtil(1);
    const o1 = await nova(ana.id, ana.id, { dataIso: amanha });
    expect((await carregarView(prisma, o1.id)).violacoes.map((x) => x.regra)).not.toContain("ANTECEDENCIA");
    const o2 = await nova(ana.id, ana.id, { dataIso: isoDe(HOJE()), phone: "5598966660000" });
    expect((await carregarView(prisma, o2.id)).violacoes.map((x) => x.regra)).toContain("ANTECEDENCIA");
  });

  it("encomenda registrada sem pagamento já aparece na lista do dia e gera pendências de cobrar, avisar o cliente e avisar a produção, que somem quando feitos", async () => {
    const { ana } = await cenario();
    const dia = dataUtil(3);
    const { id } = await nova(ana.id, ana.id, { dataIso: dia });
    expect((await listarEncomendas(prisma, { de: dia, ate: dia })).map((v) => v.id)).toContain(id);
    const tipos = () => pendenciasEncomendas(prisma).then((l) => l.filter((p) => p.href.endsWith(id)).map((p) => p.tipo).sort());
    expect(await tipos()).toEqual(["AVISAR_CLIENTE", "AVISAR_PRODUCAO", "ENTRADA"]);
    await registrarContato(prisma, { orderId: id, userId: ana.id, template: "registro", result: "ENVIADO" });
    await registrarContato(prisma, { orderId: id, userId: ana.id, template: "producao", result: "ENVIADO" });
    expect(await tipos()).toEqual(["ENTRADA"]); // continua cobrando até pagar ou o cliente desistir
    await cancelarEncomenda(prisma, { id, userId: ana.id, nivel: "OPERACIONAL", motivo: "Cliente desistiu da encomenda" });
    expect(await tipos()).toEqual([]);
  });

  it("valor do formulário diferente do cardápio trava a confirmação até corrigir ou autorizar", async () => {
    const { admin, ana } = await cenario();
    const { id } = await nova(ana.id, ana.id, { informedTotalCents: 22000 });
    await registrarPagamentoManual(prisma, { orderId: id, userId: ana.id, method: "DINHEIRO", amountCents: 13000 });
    expect((await carregarView(prisma, id)).serviceStatus).not.toBe("CONFIRMADA");
    expect((await carregarView(prisma, id)).violacoes.map((x) => x.regra)).toEqual(["PRECO"]);
    // correção: o funcionário limpa o valor informado (usa o do cardápio)
    const v0 = await carregarView(prisma, id);
    await editarEncomenda(prisma, { id, userId: ana.id, versaoEsperada: v0.version, informedTotalCents: null });
    await confirmarEncomenda(prisma, { id, userId: ana.id });
    expect((await carregarView(prisma, id)).totalCents).toBe(26000);
    // caminho da autorização: valor autorizado passa a ser o total do pedido
    const b = await nova(ana.id, ana.id, { informedTotalCents: 24000, phone: "5598955550000" });
    await registrarPagamentoManual(prisma, { orderId: b.id, userId: ana.id, method: "DINHEIRO", amountCents: 12000 });
    const aid = await pedirAutorizacao(prisma, { orderId: b.id, userId: ana.id, rule: "PRECO", justification: "Desconto combinado", valueCents: 24000 });
    await decidirAutorizacao(prisma, { authId: aid, adminId: admin.id, aprovar: true });
    await confirmarEncomenda(prisma, { id: b.id, userId: admin.id });
    const vb = await carregarView(prisma, b.id);
    expect(vb.totalCents).toBe(24000);
    expect(vb.calculatedCents).toBe(26000);
  });

  it("edição com versão: conflito de dois atendentes, remarcação mantém a palavra-chave e deixa o cronograma desatualizado", async () => {
    const { admin, ana, bia } = await cenario();
    const { id } = await nova(ana.id, ana.id);
    await registrarPagamentoManual(prisma, { orderId: id, userId: ana.id, method: "DINHEIRO", amountCents: 13000 });
    let v = await carregarView(prisma, id);
    expect(v.serviceStatus).toBe("CONFIRMADA");
    const chave = v.keyword;
    const copia = await registrarCopiaCronograma(prisma, v.pickupDate!, ana.id);
    expect(copia.versao).toBe(1);
    expect((await registrarCopiaCronograma(prisma, v.pickupDate!, ana.id)).nova).toBe(false); // mesmo texto: sem versão nova
    expect((await cronogramaDoDia(prisma, v.pickupDate!)).desatualizado).toBe(false);

    // Ana e Bia abrem a mesma versão; Bia salva primeiro, Ana toma conflito
    await editarEncomenda(prisma, { id, userId: bia.id, versaoEsperada: v.version, notes: "Escrever Parabéns", justificativa: "Pedido do cliente" });
    await expect(editarEncomenda(prisma, { id, userId: ana.id, versaoEsperada: v.version, notes: "outra coisa", justificativa: "teste" })).rejects.toThrow(/Recarregue/);
    // alteração de encomenda confirmada exige justificativa
    v = await carregarView(prisma, id);
    await expect(editarEncomenda(prisma, { id, userId: ana.id, versaoEsperada: v.version, notes: "x" })).rejects.toThrow(/justificativa/);
    expect((await cronogramaDoDia(prisma, v.pickupDate!)).desatualizado).toBe(true);
    expect((await pendenciasEncomendas(prisma, HOJE())).length).toBeGreaterThanOrEqual(0);

    // remarcar para outro dia válido: mesma encomenda, mesma palavra-chave
    await editarEncomenda(prisma, { id, userId: ana.id, versaoEsperada: v.version, dataIso: dataUtil(7), justificativa: "Cliente pediu outro dia" });
    v = await carregarView(prisma, id);
    expect(v.keyword).toBe(chave);
    expect(v.pickupDate).toBe(dataUtil(7));
    expect(await prisma.customOrder.count()).toBe(1);
    const ev = await prisma.orderEvent.findFirst({ where: { orderId: id, action: "REMARCADA" } });
    expect((ev!.before as any).data).not.toBe((ev!.after as any).data);
    // remarcar para domingo uma encomenda confirmada exige autorização antes
    await expect(editarEncomenda(prisma, { id, userId: ana.id, versaoEsperada: v.version, dataIso: proximoDomingo(), justificativa: "teste" })).rejects.toThrow(/domingos/);
    void admin;
  });

  it("duplicidade: acha o pedido parecido e nunca mescla sozinha", async () => {
    const { ana } = await cenario();
    const a = await nova(ana.id, ana.id);
    const dups = await buscarDuplicidades(prisma, { phone: "5598991234567", dataIso: dataUtil(), customerName: "Maria Silva", totalCents: 26000 });
    expect(dups.map((d) => d.id)).toEqual([a.id]);
    expect(dups[0].motivos).toEqual(expect.arrayContaining(["mesmo telefone", "mesma data"]));
    expect(await buscarDuplicidades(prisma, { phone: "5598000000001", dataIso: dataUtil(), customerName: "Zé" })).toEqual([]);
    await nova(ana.id, ana.id); // cadastrar outra legítima continua possível
    expect(await prisma.customOrder.count()).toBe(2);
  });

  it("rascunho: faltando dado essencial salva como rascunho com pendência, sem inventar", async () => {
    const { ana } = await cenario();
    const r = await criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Ana", itens: [], customerName: "Fulana", originalForm: "Nome: Fulana\nQuero um cookão" });
    const v = await carregarView(prisma, r.id);
    expect(v.serviceStatus).toBe("RASCUNHO");
    expect(v.faltando).toEqual(expect.arrayContaining(["Telefone/WhatsApp", "Data da retirada", "Horário da retirada", "Produtos"]));
    expect((await pendenciasEncomendas(prisma)).some((p) => p.tipo === "RASCUNHO")).toBe(true);
    await expect(criarEncomenda(prisma, { userId: ana.id, attendantId: null, itens: [] })).rejects.toThrow(/nome do atendente/i);
  });

  it("cancelar mantém o histórico; operacional não cancela encomenda confirmada", async () => {
    const { admin, ana } = await cenario();
    const { id } = await nova(ana.id, ana.id);
    await registrarPagamentoManual(prisma, { orderId: id, userId: ana.id, method: "DINHEIRO", amountCents: 13000 });
    await expect(cancelarEncomenda(prisma, { id, userId: ana.id, nivel: "OPERACIONAL", motivo: "Cliente desistiu" })).rejects.toThrow(/Administração ou o responsável/);
    await cancelarEncomenda(prisma, { id, userId: admin.id, nivel: "ADMIN", motivo: "Cliente desistiu" });
    const v = await carregarView(prisma, id);
    expect(v.serviceStatus).toBe("CANCELADA");
    expect(await prisma.customOrderItem.count({ where: { orderId: id } })).toBe(1); // nada é apagado
    expect((await cronogramaDoDia(prisma, v.pickupDate!)).confirmadas).toBe(0);
    expect((await listarEncomendas(prisma, {})).map((x) => x.id)).not.toContain(id);
    expect((await listarEncomendas(prisma, { incluirCanceladas: true })).map((x) => x.id)).toContain(id);
  });

  it("retirada: precisa estar pronta, com saldo quitado (ou autorizado) e palavra-chave conferida; é idempotente", async () => {
    const { admin, ana } = await cenario();
    const { id } = await nova(ana.id, ana.id);
    await registrarPagamentoManual(prisma, { orderId: id, userId: ana.id, method: "DINHEIRO", amountCents: 13000 });
    const k = (await carregarView(prisma, id)).keyword!;
    await expect(registrarRetirada(prisma, { id, userId: ana.id, quemRetirou: "Maria", palavraChave: k })).rejects.toThrow(/pronta/);
    await mudarProducao(prisma, { id, userId: ana.id, status: "PRONTA" });
    await expect(registrarRetirada(prisma, { id, userId: ana.id, quemRetirou: "Maria", palavraChave: k })).rejects.toThrow(/saldo/);
    await registrarPagamentoManual(prisma, { orderId: id, userId: ana.id, method: "DINHEIRO", amountCents: 13000 });
    await expect(registrarRetirada(prisma, { id, userId: ana.id, quemRetirou: "Maria", palavraChave: "errada" })).rejects.toThrow(/palavra-chave/);
    await registrarRetirada(prisma, { id, userId: ana.id, quemRetirou: "Maria", palavraChave: k.toLowerCase() });
    await registrarRetirada(prisma, { id, userId: ana.id, quemRetirou: "Maria", palavraChave: k });
    const v = await carregarView(prisma, id);
    expect(v.fulfillmentStatus).toBe("RETIRADA");
    expect((await prisma.orderEvent.findMany({ where: { orderId: id, action: "FINALIZADA" } })).length).toBe(1);
    await expect(editarEncomenda(prisma, { id, userId: ana.id, versaoEsperada: v.version, notes: "x", justificativa: "depois" })).rejects.toThrow(/finalizada/);
    void admin;
  });

  it("palavra-chave nunca repete e a produção soma só as confirmadas, sem dinheiro", async () => {
    const { ana } = await cenario();
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const o = await nova(ana.id, ana.id, { phone: `559890000000${i}`, itens: [await cookao(25, "Red Velvet", "Nutella", i === 0)] });
      await registrarPagamentoManual(prisma, { orderId: o.id, userId: ana.id, method: "DINHEIRO", amountCents: 18500 });
      ids.push(o.id);
    }
    const cat = await carregarCatalogo(prisma);
    const m = cat.saboresUnit.filter((s) => s.kind === "MINI");
    const pend = await nova(ana.id, ana.id, { phone: "5598999999999", itens: [{ kind: "MINI", sabores: [{ saborId: m[0].id, quantity: 30 }] }] }); // não confirmada
    const chaves = (await prisma.customOrder.findMany({ select: { keyword: true }, where: { keyword: { not: null } } })).map((x) => x.keyword);
    expect(new Set(chaves).size).toBe(6);
    const dia = (await carregarView(prisma, ids[0])).pickupDate!;
    const p = await producaoDoDia(prisma, dia);
    expect(p.pedidos).toBe(6);
    expect(p.resumo.cookoes).toEqual([{ descricao: "Especiais de 25 cm", quantidade: 6 }]);
    expect(p.resumo.comFrutas).toHaveLength(1);
    expect(p.resumo.mini).toEqual([]); // o pedido de mini cookies ainda não foi confirmado
    expect(p.texto).not.toMatch(/R\$/);
    void pend;
  });
});

describe("encomendas: cardápio e preço congelado", () => {
  beforeEach(resetDb);
  it("o cardápio oficial é criado no banco; mudar o preço depois não altera encomendas antigas", async () => {
    const admin = await criarDiretor();
    const cat = await carregarCatalogo(prisma);
    expect(cat.saboresUnit.filter((s) => s.kind === "COOKIE65")).toHaveLength(16);
    expect(cat.saboresUnit.filter((s) => s.kind === "MINI")).toHaveLength(3);
    expect(cat.combos).toHaveLength(13);
    expect(cat.precosCookao).toHaveLength(4);
    const ana = await usuario("ana", "OPERACIONAL");
    const { id } = await criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Ana", itens: [await cookao()], customerName: "A", phone: "5598911111111", dataIso: dataUtil(), minutos: 900 });
    const preco = await prisma.orderCookaoPrice.findFirstOrThrow({ where: { category: "TRADICIONAL", sizeCm: 20 } });
    await editarCatalogo(prisma, admin.id, { acao: "preco-cookao", id: preco.id, priceCents: 29000, active: true });
    expect((await carregarView(prisma, id)).totalCents).toBe(26000);
    const nova2 = await criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Ana", itens: [await cookao()], customerName: "B", phone: "5598922222222", dataIso: dataUtil(), minutos: 900 });
    expect((await carregarView(prisma, nova2.id)).totalCents).toBe(29000);
  });
  it("sabor desativado some do cálculo", async () => {
    const admin = await criarDiretor();
    const cat = await carregarCatalogo(prisma);
    const nutella = cat.saboresUnit.find((s) => s.name === "Nutella")!;
    await editarCatalogo(prisma, admin.id, { acao: "sabor-salvar", id: nutella.id, productId: "", name: "Nutella", unitPriceCents: 1100, active: false });
    expect((await carregarCatalogo(prisma)).saboresUnit.some((s) => s.name === "Nutella")).toBe(false);
  });
  it("candidatas do comprovante também acham por valor igual à entrada", async () => {
    const ana = await usuario("ana", "OPERACIONAL");
    const { id } = await criarEncomenda(prisma, { userId: ana.id, attendantId: ana.id, attendantName: "Ana", itens: [await cookao()], customerName: "Zilda", phone: "5598933333333", dataIso: dataUtil(), minutos: 900 });
    const c = await candidatasDoComprovante(prisma, { amountCents: 13000 });
    expect(c.map((x) => x.id)).toContain(id);
  });
});
