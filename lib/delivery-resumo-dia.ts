import { Prisma, PrismaClient } from "@prisma/client";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { resumoGeral } from "@/lib/delivery-fechamento";
import { fechamentoAtivo } from "@/lib/delivery-caixa";
import { analisarErros } from "@/lib/delivery-analises";
import { relatorioMotoboy } from "@/lib/delivery-relatorio-motoboy";
import { ehSaidaExcepcional } from "@/lib/delivery-labels";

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
    motoboys.push({ motoboyId: m.motoboyId, nome: m.nome, dia: rel.dias[0] ?? null });
  }

  return {
    geral,
    dataISO: dia.toISOString().slice(0, 10),
    abertura: { cents: shift.openingCashCents },
    caixaContadoCents: fechCaixa?.countedCents ?? null,
    erros,
    motoboys,
    saidasExcepcionais: movs.filter(ehSaidaExcepcional).map((x) => ({ hora: x.createdAt, categoria: x.category, party: x.party, motivo: x.reason, valorCents: x.amountCents, evidenceId: x.evidenceId })),
    correcoes: correcoes.map((c) => ({ hora: c.createdAt, kind: c.kind, summary: c.summary, message: c.message, status: c.status, nota: c.resolutionNote })),
  };
}
