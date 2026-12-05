import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { criarDiretor } from "./helpers";
import { salvarEvidencia } from "../lib/storage";
import { dataDoExpediente } from "../lib/delivery-date";
import { abrirExpediente } from "../lib/delivery-shift";
import { criarAcessoDelivery } from "../lib/delivery-acessos";
import { criarBairro, criarMotoboy } from "../lib/delivery-cadastros";
import { criarRota, registrarPedido } from "../lib/delivery-pedidos";
import { resumoDetalhadoDoDia } from "../lib/delivery-resumo-dia";
import { docResumoDia } from "../lib/exportacao-resumo-dia";
import { idsDeFotos, prepararFotos } from "../lib/exportacao-fotos";
import { registrarReenvio, registrarRetorno, registrarTaxaExtra } from "../lib/delivery-ocorrencias";
import { criarMaquininha, devolverMaquininha, entregarMaquininha } from "../lib/delivery-maquininhas";
import { fecharCaixa, registrarMovimento, saldoDoCaixa } from "../lib/delivery-caixa";
import { encerrarExpediente, fecharMotoboy, resumoGeral } from "../lib/delivery-fechamento";
import { relatorioMotoboy } from "../lib/delivery-relatorio-motoboy";
import { analisarErros, analisarPeriodo } from "../lib/delivery-analises";
import { periodoDoCiclo, registrarPagamento, resumoPagamentos, saldoDoPeriodo } from "../lib/delivery-pagamentos";
import { criarSolicitacao, resolverSolicitacao } from "../lib/delivery-solicitacoes";
import { checklistDoDia } from "../lib/delivery-checklist";
import { listarFotos } from "../lib/delivery-fotos";
import { paraExcel, paraPdf, paraTexto } from "../lib/exportacao";
import { docAnalisePeriodo, docPagamentos, docRelatorioMotoboy } from "../lib/exportacao-relatorios";

const CAB = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
let n = 0;
const bytes = () => Buffer.concat([CAB, Buffer.from(`dia-${++n}-${Math.random()}`)]);

/**
 * Um dia inteiro de ponta a ponta, do jeito que a loja vai usar — e a conferência de que TODAS as telas
 * (relatório do motoboy, análises, fechamento, pagamentos, exportações) mostram os mesmos números.
 */
describe("dia completo: tudo flui e os números batem entre as telas", () => {
  beforeEach(resetDb);

  it("abrir → lançar → ocorrências → fechar motoboys → caixa → encerrar → relatórios → pagamentos → correção", async () => {
    const hoje = dataDoExpediente();
    const adm = await criarDiretor();
    const op = await criarAcessoDelivery(prisma, { adminId: adm.id, level: "OPERACIONAL", usuario: "Teste.Login", senha: "senha-de-teste-9" });
    const U = op.id; // quem registra
    const foto = async (kind: any) => (await salvarEvidencia(prisma, { kind, data: bytes(), uploadedById: U })).id;

    const ze = await criarMotoboy(prisma, adm.id, { fullName: "Zé", modality: "FIXO", pixKeyType: "TELEFONE", pixKey: "98999990000", pixHolderName: "Zé" } as any);
    const beto = await criarMotoboy(prisma, adm.id, { fullName: "Beto", modality: "FIXO" });
    const farol = await criarBairro(prisma, adm.id, { name: "Ponta do Farol", aliases: [], internalFeeCents: 800 });
    const calhau = await criarBairro(prisma, adm.id, { name: "Calhau", aliases: [], internalFeeCents: 1000 });

    // ---- antes de abrir
    let ck = await checklistDoDia(prisma, { admin: true, hoje });
    expect(ck.itens.find((i) => i.id === "abrir")!.estado).toBe("pendente");

    // ---- abertura
    const shift = await abrirExpediente(prisma, { userId: U, businessDate: hoje, openingCashCents: 20000, evidenceId: await foto("CAIXA_ABERTURA"), motoboyIds: [ze.id, beto.id] });
    ck = await checklistDoDia(prisma, { admin: false, hoje });
    expect(ck.itens.find((i) => i.id === "abrir")!.estado).toBe("ok");
    expect(ck.itens.find((i) => i.id === "caixa")!.estado).toBe("pendente");
    expect(ck.itens.some((i) => i.grupo === "ADMIN")).toBe(false); // operador não vê a parte da Administração

    const maq = await criarMaquininha(prisma, adm.id, { label: "Stone 1" });
    await entregarMaquininha(prisma, { userId: U, machineId: maq.id, motoboyId: ze.id, shiftId: shift.id });
    expect((await checklistDoDia(prisma, { admin: false, hoje })).itens.find((i) => i.id === "maquininhas")!.estado).toBe("pendente");

    // ---- entregas (tudo manual + foto)
    const rotaZe = await criarRota(prisma, { userId: U, shiftId: shift.id, motoboyId: ze.id });
    const rotaBeto = await criarRota(prisma, { userId: U, shiftId: shift.id, motoboyId: beto.id });
    const ped = async (extra: Record<string, unknown>) => registrarPedido(prisma, { userId: U, shiftId: shift.id, evidenceId: await foto("COMANDA"), ...extra } as any);
    await ped({ motoboyId: ze.id, routeId: rotaZe.id, source: "IFOOD", neighborhoodId: farol.id, orderNumber: "1", customerName: "Ana", ifoodFeeCents: 900 });
    await ped({ motoboyId: ze.id, routeId: rotaZe.id, source: "IFOOD", neighborhoodId: farol.id, orderNumber: "2", customerName: "Bia", ifoodFeeCents: 900 });
    await ped({ motoboyId: ze.id, routeId: rotaZe.id, source: "IFOOD", neighborhoodRaw: "Bairro Novo", orderNumber: "3", customerName: "Caio", ifoodFeeCents: 800, typedFeeCents: 700 });
    await ped({ motoboyId: beto.id, routeId: rotaBeto.id, source: "IFOOD", neighborhoodId: calhau.id, orderNumber: "4", customerName: "Dani", ifoodFeeCents: 1200 });
    const manual = await ped({ motoboyId: beto.id, source: "MANUAL", neighborhoodId: farol.id, customerName: "Edu", manualReason: "Cliente ligou no balcão", typedFeeCents: 800 });
    await ped({ motoboyId: beto.id, source: "MANUAL", neighborhoodId: farol.id, customerName: "Fê", manualReason: "Pedido do site", typedFeeCents: 800, alreadyInOwnSite: true }); // já no relatório do site: não soma

    // ---- ocorrências (reenvio pago a quem faz o reenvio; retorno e taxa extra)
    await registrarReenvio(prisma, {
      userId: U, shiftId: shift.id, origin: "IFOOD", originalOrderNumber: "9", motoboyId: ze.id, originalMotoboyId: beto.id, routeId: rotaZe.id, errorType: "SABOR_INCORRETO",
      description: "Foram 2 Red Ninho no lugar de Tradicional", sector: "Pronta Entrega", reentregaFeeCents: 800, comandaDeliveryFeeCents: 800, evidenceId: await foto("COMANDA_REENVIO"),
      products: [{ name: "Red Ninho", qtyAffected: 2, unitPriceCents: 1600 }],
    });
    await registrarRetorno(prisma, { userId: U, shiftId: shift.id, motoboyId: beto.id, reason: "BUSCAR_PEDIDO_ERRADO", description: "Buscou o pedido errado", amountCents: 600, evidenceId: await foto("RETORNO") });
    await registrarTaxaExtra(prisma, { userId: U, shiftId: shift.id, motoboyId: ze.id, reason: "ESPERA_ADICIONAL", description: "Esperou 20 min o cliente", requestedCents: 1000, registeredCents: 1000, evidenceId: await foto("TAXA_EXTRA") });

    // ---- caixa: troco (normal) + uma saída exceção
    await registrarMovimento(prisma, { userId: U, shiftId: shift.id, kind: "SAIDA", category: "TROCO_ENTREGA", amountCents: 2000, party: "Beto", reason: "Troco R$ 50 pro pedido 4", evidenceId: await foto("CAIXA_MOVIMENTO") });
    await registrarMovimento(prisma, { userId: U, shiftId: shift.id, kind: "SAIDA", category: "COMPRA_MATERIAL", amountCents: 1500, party: "Papelaria", reason: "Compra de sacolas de papel para as entregas", evidenceId: await foto("CAIXA_MOVIMENTO") });

    // ---- fechamento dos motoboys
    await fecharMotoboy(prisma, {
      userId: U, shiftId: shift.id, motoboyId: ze.id, siteCount: 5, siteFeesCents: 4000, siteReportEvidenceId: await foto("RELATORIO_SITE"), cardTotalCents: 9000, cardReportEvidenceId: await foto("EXTRATO_MAQUININHA"),
      reportedCents: 10300, divergenceReason: "Motoboy contou mais uma entrega do site", cashHandedCents: 3000, cashEvidenceId: await foto("CAIXA_MOVIMENTO"),
    });
    await fecharMotoboy(prisma, { userId: U, shiftId: shift.id, motoboyId: beto.id, siteCount: 0, siteFeesCents: 0, semEntregasSite: true, reportedCents: 4400 });
    await devolverMaquininha(prisma, { userId: U, machineId: maq.id });

    // ---- caixa: esperado = 20000 − 2000 − 1500 + 3000 (dinheiro do Zé) = 19500
    expect((await saldoDoCaixa(prisma, shift.id)).esperadoCents).toBe(19500);
    await fecharCaixa(prisma, { userId: U, shiftId: shift.id, countedCents: 19500, evidenceId: await foto("CAIXA_FECHAMENTO") });
    ck = await checklistDoDia(prisma, { admin: true, hoje });
    expect(ck.itens.find((i) => i.id === "maquininhas")!.estado).toBe("ok");
    expect(ck.itens.find((i) => i.id === "fechar-motoboys")!.estado).toBe("ok");
    expect(ck.itens.find((i) => i.id === "caixa")!.estado).toBe("ok");
    expect(ck.itens.find((i) => i.id === "caixa-saidas")!.estado).toBe("atencao"); // a compra de material é exceção
    expect(ck.itens.find((i) => i.id === "divergencias")!.estado).toBe("atencao"); // a equipe já justificou; a Administração decide
    expect(ck.itens.find((i) => i.id === "encerrar")!.estado).toBe("pendente");

    // ---- encerrar e enviar
    const fim = await encerrarExpediente(prisma, { userId: U, shiftId: shift.id });
    expect(fim.status).toBe("FECHADO");
    ck = await checklistDoDia(prisma, { admin: true, hoje });
    expect(ck.itens.find((i) => i.id === "encerrar")!.estado).toBe("ok");
    expect(ck.progresso.feitos).toBe(ck.progresso.total);
    expect(ck.itens.find((i) => i.id === "adm-conferir")!.estado).toBe("pendente"); // bairro novo etc. esperam a Administração

    // ---- OS NÚMEROS BATEM ENTRE AS TELAS
    // Zé: pedidos 800+800+700 + reenvio 800 + taxa extra 1000 + site 4000 + combustível 2000 = 10100 · Beto: 1000+800 + retorno 600 + combustível 2000 = 4400
    const [relZe, relBeto, analise, erros, geral] = await Promise.all([
      relatorioMotoboy(prisma, { motoboyId: ze.id, de: hoje, ate: hoje, comPagamentos: true }),
      relatorioMotoboy(prisma, { motoboyId: beto.id, de: hoje, ate: hoje, comPagamentos: true }),
      analisarPeriodo(prisma, hoje, hoje),
      analisarErros(prisma, hoje, hoje),
      resumoGeral(prisma, shift.id),
    ]);
    const nomeA = (nome: string) => analise.motoboys.find((m) => m.nome === nome)!;
    expect(relZe.totais.totalCents).toBe(10100);
    expect(relBeto.totais.totalCents).toBe(4400);
    expect(nomeA("Zé").totalCents).toBe(10100);
    expect(nomeA("Beto").totalCents).toBe(4400);
    expect(analise.totais.totalCents).toBe(14500);
    expect(analise.porDia.reduce((a, d) => a + d.totalCents, 0)).toBe(14500);
    expect(geral.totais.calculadoCents).toBe(14500); // soma dos fechamentos congelados
    expect(geral.totais.divergenciaCents).toBe(200);
    expect(geral.totais.cartaoCents).toBe(9000);
    expect(geral.totais.dinheiroEntregueCents).toBe(3000);
    expect(relZe.totais.entregas).toBe(3);
    expect(relBeto.totais.entregas).toBe(2); // a manual "já no site" não conta
    expect(relZe.dias[0].fechamento!.divergenciaCents).toBe(200);
    expect(erros.totais.prejuizoCents).toBe(4000);
    expect(erros.taxasPorMotoboy).toEqual([{ nome: "Zé", qtd: 1, taxaCents: 800 }]); // a taxa vai pra quem fez o reenvio

    // ---- exportações com os mesmos números
    expect(paraTexto(docRelatorioMotoboy(relZe))).toContain("TOTAL que o motoboy fez: R$ 101,00");
    expect(paraTexto(docAnalisePeriodo(analise, erros))).toContain("TOTAL pros motoboys: R$ 145,00");

    // ---- resumo completo do dia: cada motoboy, cada entrega, pedidos errados, quem errou e prejuízo
    const resumo = docResumoDia(await resumoDetalhadoDoDia(prisma, shift.id));
    const txt = paraTexto(resumo);
    expect(txt).toContain("Resumo completo do dia");
    expect(txt).toContain("Motoboy: Zé — R$ 101,00");
    expect(txt).toContain("Motoboy: Beto — R$ 44,00");
    expect(txt).toContain("Entregas de Zé");
    expect(txt).toContain("iFood #1");
    expect(txt).toContain("Feito no site próprio / sistema — digitado no fechamento (5 entregas): R$ 40,00");
    expect(txt).toContain("Ajuda de combustível");
    expect(txt).toContain("PREJUÍZO TOTAL do dia com erros: R$ 40,00");
    expect(txt).toContain("Quem errou (equipe)");
    expect(txt).toContain("Pronta Entrega");
    expect(txt).toContain("Cada pedido errado");
    expect(idsDeFotos(resumo).length).toBeGreaterThan(0);
    // caixa (abertura e fechamento com foto), quanto cada um fez e o total a pagar no fim
    const t2 = txt.replace(/\u00a0/g, " ");
    expect(t2).toContain("Caixa do dia");
    expect(t2).toContain("Fotos do caixa (abertura e fechamento)");
    expect(t2).toContain("Abertura do caixa");
    expect(t2).toContain("Fechamento do caixa");
    expect(t2).toContain("Quanto cada motoboy fez no dia");
    expect(t2).toContain("TOTAL A PAGAR AOS MOTOBOYS NO DIA: R$ 145,00");
    expect(t2.indexOf("Pedidos errados e prejuízo da loja")).toBeLessThan(t2.indexOf("Quanto cada motoboy fez no dia"));
    expect(t2.indexOf("Quanto cada motoboy fez no dia")).toBeLessThan(t2.indexOf("Motoboy: Zé"));
    const fotosCaixa = resumo.secoes.filter((x) => x.tipo === "fotos" && x.titulo?.startsWith("Fotos do caixa")).flatMap((x) => (x as any).itens);
    expect(fotosCaixa).toHaveLength(2);
    const fotosResumo = await prepararFotos(idsDeFotos(resumo), async (id) => { const ev = await prisma.evidence.findUnique({ where: { id }, select: { data: true } }); return ev ? Buffer.from(ev.data) : null; });
    expect(Buffer.from((await paraPdf(resumo, fotosResumo)).slice(0, 4)).toString()).toBe("%PDF");
    expect((await paraExcel(resumo, fotosResumo)).length).toBeGreaterThan(1000);

    // ---- pagamentos (admin): ganho = o mesmo total; parcial por Pix; não passa do saldo; dinheiro só com o dia aberto
    const { de, ate } = periodoDoCiclo("SEMANA", hoje);
    expect((await saldoDoPeriodo(prisma, ze.id, de, ate)).ganhoCents).toBe(10100);
    const pagar = async (extra: Record<string, unknown>) => registrarPagamento(prisma, { userId: adm.id, motoboyId: ze.id, kind: "PAGAMENTO", cycle: "SEMANA", refDate: hoje, evidenceId: (await salvarEvidencia(prisma, { kind: "PAGAMENTO_MOTOBOY", data: bytes(), uploadedById: adm.id })).id, ...extra } as any);
    await pagar({ amountCents: 5000, method: "PIX" });
    await expect(pagar({ amountCents: 6000, method: "PIX" })).rejects.toMatchObject({ codigo: "PAGAMENTO_MAIOR_QUE_SALDO" });
    await expect(pagar({ amountCents: 1000, method: "DINHEIRO" })).rejects.toMatchObject({ codigo: "EXPEDIENTE_FECHADO" });
    const pg = await resumoPagamentos(prisma, de, ate);
    expect(pg.motoboys.find((m) => m.nome === "Zé")).toMatchObject({ ganhoCents: 10100, pagoCents: 5000, saldoCents: 5100, situacao: "PARCIAL" });
    expect(pg.motoboys.find((m) => m.nome === "Beto")).toMatchObject({ ganhoCents: 4400, saldoCents: 4400 });
    expect(paraTexto(docPagamentos(pg))).toContain("A PAGAR (saldo): R$ 95,00");

    // ---- correção: operador pede, Administração aprova; os totais se ajustam em todas as telas
    const s = await criarSolicitacao(prisma, { userId: U, kind: "CANCELAR_PEDIDO", targetId: manual.id, message: "Esse pedido manual foi lançado por engano" });
    await resolverSolicitacao(prisma, { adminId: adm.id, id: s.id, decisao: "APROVAR" });
    const analise2 = await analisarPeriodo(prisma, hoje, hoje);
    expect(analise2.totais.totalCents).toBe(13700);
    expect(analise2.porDia.reduce((a, d) => a + d.totalCents, 0)).toBe(13700);
    expect((await saldoDoPeriodo(prisma, beto.id, de, ate)).ganhoCents).toBe(3600);

    // ---- fotos: tudo que foi enviado aparece, e o que pede atenção está marcado
    const fotos = await listarFotos(prisma, { de: hoje.toISOString().slice(0, 10), ate: hoje.toISOString().slice(0, 10) });
    expect(fotos.resumo.total).toBeGreaterThanOrEqual(20);
    expect(fotos.resumo.erros).toBe(1);
    expect(fotos.resumo.atencao).toBeGreaterThan(0);
    expect(fotos.resumo.cancelados).toBeGreaterThanOrEqual(1);
    expect(fotos.itens.some((i) => i.titulo.startsWith("Saída") && i.atencao)).toBe(true);
  });
});
