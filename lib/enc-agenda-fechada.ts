import type { Prisma, PrismaClient } from "@prisma/client";
import { dataDoExpediente } from "@/lib/delivery-date";
import type { ConfigRegras } from "@/lib/enc-regras";
import { brDe, dataDeIso, isoDe } from "@/lib/enc-tempo";

type Tx = PrismaClient | Prisma.TransactionClient;

/** A agenda do dia seguinte é fechada quando o caixa do Delivery é aberto. Depois disso só a Administração registra ou muda encomendas nessa data. */
export async function agendaFechada(tx: Tx, dataIso: string | null | undefined): Promise<boolean> {
  if (!dataIso) return false;
  return !!(await tx.orderAgendaClosure.findUnique({ where: { date: dataDeIso(dataIso) }, select: { id: true } }));
}

export const msgAgendaFechada = (dataIso: string) =>
  `A agenda de ${brDe(dataIso)} já foi fechada e enviada à produção. Para incluir ou mudar uma encomenda nesse dia, fale com a Administração.`;

/**
 * Só para as TELAS de cadastro/orçamento: soma os dias com agenda fechada às datas indisponíveis, para o atendente ver o aviso antes de salvar.
 * A regra de verdade é aplicada no servidor (criarEncomenda/editarEncomenda); a configuração de regras usada nas encomendas existentes NÃO leva esses dias.
 */
export async function comAgendasFechadas(tx: Tx, cfg: ConfigRegras): Promise<ConfigRegras> {
  const fechadas = await tx.orderAgendaClosure.findMany({ where: { date: { gte: dataDoExpediente() } }, select: { date: true } });
  const bloqueadas = { ...cfg.bloqueadas };
  for (const f of fechadas) { const iso = isoDe(f.date); if (bloqueadas[iso] === undefined) bloqueadas[iso] = "a agenda desse dia já foi fechada e enviada à produção"; }
  return { ...cfg, bloqueadas };
}
