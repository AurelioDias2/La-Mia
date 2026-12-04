import { Prisma, PrismaClient } from "@prisma/client";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { calcularMotoboyDoExpediente, totalCalculado } from "@/lib/delivery-fechamento";
import { analisarErros } from "@/lib/delivery-analises";
import { ajustesDoExpediente } from "@/lib/delivery-ajuste-total";

type Tx = PrismaClient | Prisma.TransactionClient;
const iso = (d: Date) => d.toISOString().slice(0, 10);

export type PedidoLinha = {
  id: string; hora: Date; origem: "IFOOD" | "MANUAL"; numero: string | null; cliente: string | null; bairro: string | null;
  ifoodCents: number | null; lojaCents: number | null; provisoria: boolean; jaNoSite: boolean; status: "ATIVO" | "CANCELADO";
  conferencia: string; motivos: string[]; evidenceId: string;
};

/**
 * Tudo que um motoboy fez no período, dia a dia: rotas e entregas (com foto), reentregas, retornos, taxas extras,
 * relatório do site próprio e extrato da maquininha dos fechamentos, e o total (mesma conta do fechamento).
 * Pagamentos só entram quando `comPagamentos` (Administração/Responsável).
 */
export async function relatorioMotoboy(tx: Tx, p: { motoboyId: string; de: Date; ate: Date; comPagamentos: boolean }) {
  const motoboy = await tx.motoboy.findUnique({ where: { id: p.motoboyId }, select: { id: true, fullName: true, nickname: true } });
  if (!motoboy) throw new RegraDeliveryError("MOTOBOY_INVALIDO", "Motoboy inexistente.");

  const shifts = await tx.deliveryShift.findMany({ where: { businessDate: { gte: p.de, lte: p.ate } }, orderBy: { businessDate: "asc" }, select: { id: true, businessDate: true, status: true } });
  const dias = [];
  const tot = { divergenciaCents: 0, diasComDivergencia: 0, entregas: 0, ifoodCents: 0, manualCents: 0, siteQtd: 0, siteCents: 0, reentregaCents: 0, retornoCents: 0, extrasCents: 0, ajudaCombustivelCents: 0, ajusteAdmCents: 0, diasTrabalhados: 0, cartaoCents: 0, totalCents: 0 };

  for (const sh of shifts) {
    const [rotas, pedidos, incidentes, retornos, extras, fechamento, calc] = await Promise.all([
      tx.deliveryRoute.findMany({ where: { shiftId: sh.id, motoboyId: p.motoboyId }, orderBy: { departedAt: "asc" } }),
      tx.deliveryOrder.findMany({ where: { shiftId: sh.id, motoboyId: p.motoboyId }, orderBy: { createdAt: "asc" } }),
      tx.wrongOrderIncident.findMany({ where: { shiftId: sh.id, status: "ATIVO", OR: [{ motoboyId: p.motoboyId }, { returnMotoboyId: p.motoboyId }] }, orderBy: { createdAt: "asc" } }),
      tx.motoboyReturn.findMany({ where: { shiftId: sh.id, motoboyId: p.motoboyId, status: "ATIVO" }, orderBy: { createdAt: "asc" } }),
      tx.extraFee.findMany({ where: { shiftId: sh.id, motoboyId: p.motoboyId, status: "ATIVO" }, orderBy: { createdAt: "asc" } }),
      tx.motoboyClosing.findFirst({ where: { shiftId: sh.id, motoboyId: p.motoboyId, status: "ATIVO" } }),
      calcularMotoboyDoExpediente(tx, sh.id, p.motoboyId),
    ]);
    const ajusteAdm = (await ajustesDoExpediente(tx, sh.id)).get(p.motoboyId) ?? null;
    const temAtividade = rotas.length + pedidos.length + incidentes.length + retornos.length + extras.length > 0 || !!fechamento || !!ajusteAdm;
    if (!temAtividade) continue;

    const linha = (o: (typeof pedidos)[number]): PedidoLinha => ({
      id: o.id, hora: o.createdAt, origem: o.source, numero: o.orderNumber, cliente: o.customerName, bairro: o.neighborhoodRaw,
      ifoodCents: o.ifoodFeeCents, lojaCents: o.internalFeeCents, provisoria: o.feeProvisional, jaNoSite: o.alreadyInOwnSite, status: o.status,
      conferencia: o.reviewStatus, motivos: o.status === "ATIVO" ? o.reviewReasons : [], evidenceId: o.evidenceId,
    });
    const rotasOut = rotas.map((r, i) => ({ id: r.id, numero: i + 1, saiu: r.departedAt, voltou: r.returnedAt, pedidos: pedidos.filter((o) => o.routeId === r.id).map(linha) }));
    const soltos = pedidos.filter((o) => !o.routeId).map(linha);

    const site = fechamento?.siteFeesCents ?? 0;
    // Dia fechado usa a ajuda de combustível congelada no fechamento; dia em aberto usa a da atividade lançada.
    const ajuda = fechamento ? fechamento.fuelAidCents : calc.ajudaCombustivelCents;
    const totalBaseDia = totalCalculado(calc, site, ajuda);
    const deltaAdm = ajusteAdm?.deltaCents ?? 0;
    const totalDia = totalBaseDia + deltaAdm;
    const ativos = pedidos.filter((o) => o.status === "ATIVO" && !o.alreadyInOwnSite);
    tot.entregas += ativos.length;
    tot.ifoodCents += calc.ifoodFeesCents;
    tot.manualCents += calc.manualFeesCents;
    tot.siteQtd += fechamento?.siteCount ?? 0;
    tot.siteCents += site;
    tot.reentregaCents += calc.reentregaCents;
    tot.retornoCents += calc.retornoCents;
    tot.extrasCents += calc.extrasCents;
    tot.ajudaCombustivelCents += ajuda;
    if (ajuda > 0) tot.diasTrabalhados++;
    tot.cartaoCents += fechamento?.cardTotalCents ?? 0;
    tot.ajusteAdmCents += deltaAdm;
    // A divergência do que o motoboy informou considera o ajuste da Administração (total maior = divergência menor).
    const divergenciaDia = fechamento ? fechamento.divergenceCents - deltaAdm : 0;
    if (fechamento && divergenciaDia !== 0) { tot.divergenciaCents += divergenciaDia; tot.diasComDivergencia++; }
    tot.totalCents += totalDia;

    dias.push({
      data: iso(sh.businessDate), expediente: sh.status, rotas: rotasOut, soltos,
      reentregas: incidentes.map((i) => ({
        id: i.id, hora: i.createdAt, numero: i.originalOrderNumber, cliente: i.customerName,
        papel: i.motoboyId === p.motoboyId ? "reenvio" : "retorno", taxaCents: i.motoboyId === p.motoboyId ? i.reentregaFeeCents : i.returnFeeCents, evidenceId: i.evidenceId,
      })),
      retornos: retornos.map((r) => ({ id: r.id, hora: r.createdAt, numero: r.orderNumber, motivo: r.description, valorCents: r.amountCents, evidenceId: r.evidenceId })),
      extras: extras.map((e) => ({ id: e.id, hora: e.createdAt, pedido: e.orderRef, motivo: e.description, valorCents: e.registeredCents, evidenceId: e.evidenceId })),
      fechamento: fechamento && {
        siteCount: fechamento.siteCount, siteCents: fechamento.siteFeesCents, cartaoCents: fechamento.cardTotalCents, informadoCents: fechamento.reportedCents,
        divergenciaCents: divergenciaDia, motivo: fechamento.divergenceReason, dinheiroEntregueCents: fechamento.cashHandedCents,
        siteEvidenceId: fechamento.siteReportEvidenceId, cartaoEvidenceId: fechamento.cardReportEvidenceId,
      },
      calculo: { ifoodCents: calc.ifoodFeesCents, manualCents: calc.manualFeesCents, reentregaCents: calc.reentregaCents, retornoCents: calc.retornoCents, extrasCents: calc.extrasCents, ajudaCombustivelCents: ajuda },
      semFechamento: !fechamento,
      totalBaseCents: totalBaseDia,
      ajusteAdm: ajusteAdm && { deltaCents: ajusteAdm.deltaCents, finalCents: ajusteAdm.finalCents, motivo: ajusteAdm.reason, em: ajusteAdm.updatedAt },
      totalDiaCents: totalDia,
    });
  }

  let pagamentos: { id: string; tipo: string; forma: string; valorCents: number; de: string; ate: string; status: string; evidenceId: string }[] | null = null;
  if (p.comPagamentos) {
    const lista = await tx.motoboyPayment.findMany({ where: { motoboyId: p.motoboyId, periodStart: { lte: p.ate }, periodEnd: { gte: p.de } }, orderBy: { createdAt: "asc" } });
    pagamentos = lista.map((x) => ({ id: x.id, tipo: x.kind, forma: x.method, valorCents: x.amountCents, de: iso(x.periodStart), ate: iso(x.periodEnd), status: x.status, evidenceId: x.evidenceId }));
  }
  const pagoCents = pagamentos?.filter((x) => x.status === "ATIVO").reduce((a, x) => a + x.valorCents, 0) ?? null;

  // Ocorrências do período em que esse motoboy fez o reenvio ou voltou com o pedido: quem errou, cookies, prejuízo e a foto.
  const erros = await analisarErros(tx, p.de, p.ate);
  const ocorrencias = erros.lista.filter((x) => x.motoboyReenvioId === p.motoboyId || x.motoboyRetornoId === p.motoboyId).reverse();

  return { motoboy: { id: motoboy.id, nome: motoboy.nickname || motoboy.fullName }, de: iso(p.de), ate: iso(p.ate), dias, totais: tot, ocorrencias, entregasNoPeriodo: erros.totais.entregasNoPeriodo, pagamentos, pagoCents };
}

export type RelatorioMotoboy = Awaited<ReturnType<typeof relatorioMotoboy>>;

/**
 * Todos os motoboys que tiveram atividade no período, cada um com o seu relatório completo (separado),
 * mais um resumo lado a lado e o total geral. Quem não fez nada no período não aparece.
 */
export async function relatorioTodosMotoboys(tx: Tx, p: { de: Date; ate: Date; comPagamentos: boolean }) {
  const todos = await tx.motoboy.findMany({ select: { id: true, fullName: true, nickname: true } });
  todos.sort((a, b) => (a.nickname || a.fullName).localeCompare(b.nickname || b.fullName, "pt-BR"));
  const relatorios: RelatorioMotoboy[] = [];
  for (const m of todos) {
    const r = await relatorioMotoboy(tx, { motoboyId: m.id, de: p.de, ate: p.ate, comPagamentos: p.comPagamentos });
    if (r.dias.length > 0) relatorios.push(r);
  }
  const soma = (f: (r: RelatorioMotoboy) => number) => relatorios.reduce((a, r) => a + f(r), 0);
  return {
    de: iso(p.de), ate: iso(p.ate), relatorios,
    totais: {
      entregas: soma((r) => r.totais.entregas), ifoodCents: soma((r) => r.totais.ifoodCents), manualCents: soma((r) => r.totais.manualCents),
      siteQtd: soma((r) => r.totais.siteQtd), siteCents: soma((r) => r.totais.siteCents),
      reentregaCents: soma((r) => r.totais.reentregaCents), retornoCents: soma((r) => r.totais.retornoCents), extrasCents: soma((r) => r.totais.extrasCents),
      ajudaCombustivelCents: soma((r) => r.totais.ajudaCombustivelCents), ajusteAdmCents: soma((r) => r.totais.ajusteAdmCents), cartaoCents: soma((r) => r.totais.cartaoCents), totalCents: soma((r) => r.totais.totalCents),
      pagoCents: p.comPagamentos ? soma((r) => r.pagoCents ?? 0) : null,
    },
  };
}
