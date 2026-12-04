import { Prisma, PrismaClient } from "@prisma/client";
import { dataDoExpediente } from "@/lib/delivery-date";
import { calcularMotoboyDoExpediente, totalCalculado, valoresParaAnalisar } from "@/lib/delivery-fechamento";
import { ajustesDoExpediente } from "@/lib/delivery-ajuste-total";
import { saldoDoCaixa, fechamentoAtivo } from "@/lib/delivery-caixa";
import { checklistDoDia } from "@/lib/delivery-checklist";
import { rotuloMotivo } from "@/lib/comanda-campos";
import { reclamacoesDoExpediente } from "@/lib/delivery-reclamacoes";

type Tx = PrismaClient | Prisma.TransactionClient;

/**
 * "Operação de hoje" (Administração): reenvios novos e pendências no topo, e tudo que aconteceu no dia —
 * cada reenvio com foto, taxa digitada × lida, fechamento de cada motoboy (Consumer, iFood, reenvios + fotos), caixa e maquininhas.
 */
export async function operacaoDeHoje(tx: Tx, hoje: Date = dataDoExpediente()) {
  const shift = await tx.deliveryShift.findUnique({
    where: { businessDate: hoje },
    include: { motoboys: { include: { motoboy: { select: { id: true, fullName: true, nickname: true } } } } },
  });
  const checklist = await checklistDoDia(tx, { admin: true, hoje });
  const pendencias = checklist.itens.filter((i) => i.grupo === "ADMIN" && i.estado !== "ok");
  const base = { data: hoje.toISOString().slice(0, 10), pendencias, expediente: null as null | { id: string; status: string }, reenvios: [] as unknown[], motoboys: [] as unknown[], reclamacoes: [] as unknown[], valores: [] as unknown[], caixa: null as unknown, maquininhasPendentes: [] as string[] };
  if (!shift) return base;

  const nome = new Map(shift.motoboys.map((m) => [m.motoboyId, m.motoboy.nickname || m.motoboy.fullName]));
  const [incs, closings, abertas, caixa, fechCaixa] = await Promise.all([
    tx.wrongOrderIncident.findMany({ where: { shiftId: shift.id, status: "ATIVO" }, include: { products: true }, orderBy: { createdAt: "desc" } }),
    tx.motoboyClosing.findMany({ where: { shiftId: shift.id, status: "ATIVO" } }),
    tx.cardMachineAssignment.findMany({ where: { shiftId: shift.id, returnedAt: null }, include: { machine: { select: { label: true } }, motoboy: { select: { fullName: true, nickname: true } } } }),
    saldoDoCaixa(tx, shift.id),
    fechamentoAtivo(tx, shift.id),
  ]);
  const motoNome = async (id: string | null) => {
    if (!id) return null;
    if (nome.has(id)) return nome.get(id)!;
    const m = await tx.motoboy.findUnique({ where: { id }, select: { fullName: true, nickname: true } });
    return m ? m.nickname || m.fullName : "—";
  };

  const reenvios = [];
  for (const i of incs) {
    const prod = i.products[0];
    reenvios.push({
      id: i.id, hora: i.createdAt, novo: i.adminSeenAt === null, conferido: i.reviewStatus === "APROVADO", rapido: i.quickEntry,
      origem: i.origin, numero: i.originalOrderNumber, cliente: i.customerName, pedidoOriginalNoSite: !!i.originalOrderId,
      motoboyReenvio: await motoNome(i.motoboyId), motoboyOriginal: await motoNome(i.originalMotoboyId),
      qtdCookies: i.products.reduce((a, x) => a + x.qtyAffected, 0), quemErrou: i.involvedName, setor: i.sector,
      taxaDigitadaCents: i.reentregaFeeCents, taxaLidaCents: i.readFeeCents, readStatus: i.readStatus,
      diferencaCents: i.readFeeCents != null ? i.reentregaFeeCents - i.readFeeCents : null,
      prejuizoCents: i.totalCents, estimado: prod?.priceSource === "IA_MEDIA",
      motivos: i.reviewReasons.map(rotuloMotivo), ajuste: i.reviewNote, evidenceId: i.evidenceId,
    });
  }

  // Fechamento de cada motoboy do dia (com as fotos do Consumer, extrato e dinheiro entregue).
  const porMotoboy = new Map(closings.map((c) => [c.motoboyId, c]));
  const cashMovs = await tx.cashMovement.findMany({ where: { id: { in: closings.map((c) => c.cashMovementId).filter((x): x is string => !!x) } }, select: { id: true, evidenceId: true } });
  const evDinheiro = new Map(cashMovs.map((m) => [m.id, m.evidenceId]));
  const motoboys = [];
  const ajustesAdm = await ajustesDoExpediente(tx, shift.id);
  for (const sm of shift.motoboys) {
    const c = porMotoboy.get(sm.motoboyId) ?? null;
    const calc = await calcularMotoboyDoExpediente(tx, shift.id, sm.motoboyId);
    const site = c?.siteFeesCents ?? 0;
    motoboys.push({
      motoboyId: sm.motoboyId, nome: nome.get(sm.motoboyId)!, fechado: !!c,
      consumerQtd: c?.siteCount ?? 0, consumerCents: site, ifoodCents: calc.ifoodFeesCents + calc.manualFeesCents, ifoodQtd: calc.ifoodCount + calc.manualCount,
      reenviosCents: calc.reentregaCents, retornosCents: calc.retornoCents, extrasCents: calc.extrasCents, ajudaCombustivelCents: c ? c.fuelAidCents : calc.ajudaCombustivelCents, totalBaseCents: totalCalculado(calc, site, c ? c.fuelAidCents : calc.ajudaCombustivelCents), ajusteAdmCents: ajustesAdm.get(sm.motoboyId)?.deltaCents ?? 0, ajusteAdmMotivo: ajustesAdm.get(sm.motoboyId)?.reason ?? null,
      totalCents: totalCalculado(calc, site, c ? c.fuelAidCents : calc.ajudaCombustivelCents) + (ajustesAdm.get(sm.motoboyId)?.deltaCents ?? 0),
      informadoCents: c?.reportedCents ?? null, divergenciaCents: c ? c.divergenceCents - (ajustesAdm.get(sm.motoboyId)?.deltaCents ?? 0) : null, motivo: c?.divergenceReason ?? null,
      cartaoCents: c?.cardTotalCents ?? 0, dinheiroEntregueCents: c?.cashHandedCents ?? 0,
      fotoConsumer: c?.siteReportEvidenceId ?? null, fotoExtrato: c?.cardReportEvidenceId ?? null, fotoDinheiro: c?.cashMovementId ? evDinheiro.get(c.cashMovementId) ?? null : null,
    });
  }

  return {
    ...base,
    expediente: { id: shift.id, status: shift.status },
    reenvios,
    reclamacoes: await reclamacoesDoExpediente(tx, shift.id),
    valores: await valoresParaAnalisar(tx, shift.id),
    motoboys,
    caixa: {
      aberturaCents: shift.openingCashCents, fotoAbertura: shift.openingEvidenceId, esperadoCents: caixa.esperadoCents,
      fechado: !!fechCaixa, contadoCents: fechCaixa?.countedCents ?? null, divergenciaCents: fechCaixa?.divergenceCents ?? null, motivo: fechCaixa?.divergenceReason ?? null, fotoFechamento: fechCaixa?.evidenceId ?? null,
    },
    maquininhasPendentes: abertas.map((a) => `${a.machine.label} com ${a.motoboy.nickname || a.motoboy.fullName}`),
  };
}
