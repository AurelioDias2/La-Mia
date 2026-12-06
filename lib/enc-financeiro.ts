import type { OrderPaymentState } from "@prisma/client";
import { entradaMinima } from "@/lib/enc-regras";

export type PagamentoCalc = { state: OrderPaymentState; isRefund: boolean; amountCents: number; confirmedCents: number | null };

export type SituacaoPagamento =
  | "NAO_PAGO"
  | "COMPROVANTE_RECEBIDO"
  | "AGUARDANDO_CONFERENCIA"
  | "PAGAMENTO_DIVERGENTE"
  | "ENTRADA_CONFIRMADA"
  | "PARCIALMENTE_PAGO"
  | "INTEGRALMENTE_PAGO";

export const ROTULO_PAGAMENTO: Record<SituacaoPagamento, string> = {
  NAO_PAGO: "Não pago",
  COMPROVANTE_RECEBIDO: "Comprovante recebido",
  AGUARDANDO_CONFERENCIA: "Aguardando conferência",
  PAGAMENTO_DIVERGENTE: "Pagamento divergente",
  ENTRADA_CONFIRMADA: "Entrada confirmada",
  PARCIALMENTE_PAGO: "Parcialmente pago",
  INTEGRALMENTE_PAGO: "Integralmente pago",
};

export type ResumoFinanceiro = {
  totalCents: number;
  entradaMinimaCents: number;
  /** soma dos pagamentos CONFIRMADOS menos estornos confirmados */
  confirmadoCents: number;
  /** comprovantes recebidos/analisados/aguardando banco/divergentes: informado, ainda NÃO conta como pago */
  informadoNaoConfirmadoCents: number;
  saldoCents: number; // quanto falta cobrar (nunca negativo)
  excessoCents: number; // pago a mais: vai para revisão
  entradaFaltanteCents: number;
  entradaOk: boolean;
  quitado: boolean;
  temComprovanteEmConferencia: boolean;
  situacao: SituacaoPagamento;
};

/**
 * Total confirmado = soma dos pagamentos confirmados − estornos confirmados.
 * Saldo = total − confirmado. Entrada faltante = máx(0, entrada mínima − confirmado).
 * Comprovante ainda não confirmado NUNCA entra no valor pago.
 */
export function resumoFinanceiro(p: { totalCents: number; depositPercent: number }, pagamentos: PagamentoCalc[]): ResumoFinanceiro {
  const valor = (x: PagamentoCalc) => x.confirmedCents ?? x.amountCents;
  const confirmados = pagamentos.filter((x) => x.state === "CONFIRMADO");
  const confirmadoCents = confirmados.reduce((a, x) => a + (x.isRefund ? -valor(x) : valor(x)), 0);
  const abertos = pagamentos.filter((x) => !x.isRefund && (["RECEBIDO", "ANALISADO", "AGUARDANDO_BANCO", "DIVERGENTE"] as OrderPaymentState[]).includes(x.state));
  const informadoNaoConfirmadoCents = abertos.reduce((a, x) => a + x.amountCents, 0);
  const entradaMinimaCents = entradaMinima(p.totalCents, p.depositPercent);
  const saldoCents = Math.max(0, p.totalCents - confirmadoCents);
  const excessoCents = Math.max(0, confirmadoCents - p.totalCents);
  const entradaFaltanteCents = Math.max(0, entradaMinimaCents - confirmadoCents);
  // Encomenda sem valor (patrocínio de itens sem preço): conta como quitada quando há o registro confirmado do patrocínio/parceria.
  const semValorQuitado = p.totalCents === 0 && confirmados.length > 0;
  const quitado = (p.totalCents > 0 && confirmadoCents >= p.totalCents) || semValorQuitado;
  const entradaOk = (confirmadoCents > 0 && confirmadoCents >= entradaMinimaCents) || semValorQuitado;
  let situacao: SituacaoPagamento = "NAO_PAGO";
  if (quitado) situacao = "INTEGRALMENTE_PAGO";
  else if (entradaOk) situacao = "ENTRADA_CONFIRMADA";
  else if (confirmadoCents > 0) situacao = "PARCIALMENTE_PAGO";
  else if (abertos.some((x) => x.state === "DIVERGENTE")) situacao = "PAGAMENTO_DIVERGENTE";
  else if (abertos.some((x) => x.state === "AGUARDANDO_BANCO" || x.state === "ANALISADO")) situacao = "AGUARDANDO_CONFERENCIA";
  else if (abertos.length > 0) situacao = "COMPROVANTE_RECEBIDO";
  return {
    totalCents: p.totalCents, entradaMinimaCents, confirmadoCents, informadoNaoConfirmadoCents, saldoCents, excessoCents, entradaFaltanteCents, entradaOk, quitado,
    temComprovanteEmConferencia: abertos.length > 0, situacao,
  };
}
