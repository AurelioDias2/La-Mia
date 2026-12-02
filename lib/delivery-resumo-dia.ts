import { Prisma, PrismaClient } from "@prisma/client";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { resumoGeral } from "@/lib/delivery-fechamento";
import { fechamentoAtivo } from "@/lib/delivery-caixa";
import { analisarErros } from "@/lib/delivery-analises";
import { relatorioMotoboy } from "@/lib/delivery-relatorio-motoboy";
import { ehSaidaExcepcional } from "@/lib/delivery-labels";
import { conferirRelatorioSite, type LeituraRelatorioSite } from "@/lib/relatorio-site-ia";

type Tx = PrismaClient | Prisma.TransactionClient;

/**
 * Tudo que aconteceu num dia, junto, pro resumo completo (mensagem/PDF/Excel):
 * cada motoboy (entregas, valores, site próprio, total), pedidos errados com prejuízo e quem errou,
 * valores a analisar, reclamações, saídas fora do troco, pedidos de correção da equipe e pendências.
 */
export async function resumoDetalhadoDoDia(tx: Tx, shiftId: string) {
  const geral = await resumoGeral(tx, shiftId);
  const shift = await tx.deliveryShift.findUnique({ where: { id: shiftId } });
  if (!shift) throw new RegraDeliveryError("EXPEDIENTE_NAO_ENCONTRADO", "Expediente não encontrado.");
  const dia = shift.businessDate;

  const [erros, fechCaixa, movs, correcoes] = await Promise.all([
    analisarErros(tx, dia, dia),
    fechamentoAtivo(tx, shiftId),
    tx.cashMovement.findMany({ where: { shiftId, status: "ATIVO", kind: "SAIDA" }, orderBy: { createdAt: "asc" } }),
    tx.deliveryChangeRequest.findMany({ where: { createdAt: { gte: shift.openedAt, lte: shift.closedAt ?? new Date() } }, orderBy: { createdAt: "asc" } }),
  ]);

  const motoboys = [];
  for (const m of geral.motoboys) {
    const rel = await relatorioMotoboy(tx, { motoboyId: m.motoboyId, de: dia, ate: dia, comPagamentos: false });
    // Foto do relatório do site: o que foi digitado no fechamento × o que a IA leu na foto.
    const f = rel.dias[0]?.fechamento ?? null;
    let conferenciaSite = null;
    if (f && (f.siteEvidenceId || f.siteCount > 0 || f.siteCents > 0)) {
      const ev = f.siteEvidenceId ? await tx.evidence.findUnique({ where: { id: f.siteEvidenceId }, select: { aiRead: true } }) : null;
      conferenciaSite = conferirRelatorioSite({ count: f.siteCount, cents: f.siteCents, temFoto: !!f.siteEvidenceId }, (ev?.aiRead as unknown as LeituraRelatorioSite | null) ?? null);
    }
    motoboys.push({ motoboyId: m.motoboyId, nome: m.nome, dia: rel.dias[0] ?? null, conferenciaSite });
  }

  return {
    geral,
    dataISO: dia.toISOString().slice(0, 10),
    abertura: { cents: shift.openingCashCents, esperadoCents: shift.expectedOpeningCents, nota: shift.openingDivergenceNote, evidenceId: shift.openingEvidenceId, quando: shift.openedAt },
    caixaContadoCents: fechCaixa?.countedCents ?? null,
    fechamentoCaixa: fechCaixa ? { contadoCents: fechCaixa.countedCents, esperadoCents: fechCaixa.expectedCents, divergenciaCents: fechCaixa.divergenceCents, motivo: fechCaixa.divergenceReason, evidenceId: fechCaixa.evidenceId, quando: fechCaixa.closedAt } : null,
    erros,
    motoboys,
    saidasExcepcionais: movs.filter(ehSaidaExcepcional).map((x) => ({ hora: x.createdAt, categoria: x.category, party: x.party, motivo: x.reason, valorCents: x.amountCents, evidenceId: x.evidenceId })),
    emAberto: (await tx.motoboyPendency.findMany({ where: { OR: [{ shiftId }, { status: "ABERTA" }] }, include: { motoboy: { select: { fullName: true, nickname: true } }, shift: { select: { businessDate: true } }, receipts: { where: { status: "ATIVO" }, select: { amountCents: true } } }, orderBy: { createdAt: "asc" } })).map((x) => ({
      motoboy: x.motoboy.nickname || x.motoboy.fullName, tipo: x.kind, descricao: x.description, dia: x.shift.businessDate.toISOString().slice(0, 10), situacao: x.status,
      valorCents: x.amountCents, recebidoCents: x.receipts.reduce((a, r) => a + r.amountCents, 0),
    })),
    correcoes: correcoes.map((c) => ({ hora: c.createdAt, kind: c.kind, summary: c.summary, message: c.message, status: c.status, nota: c.resolutionNote })),
  };
}
