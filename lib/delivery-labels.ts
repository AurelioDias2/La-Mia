// Sem imports de servidor: pode ser usado nas telas.
export const CATEGORIAS_ENTRADA = {
  PEDIDO_DINHEIRO: "Recebimento de pedido em dinheiro",
  DINHEIRO_MOTOBOY: "Dinheiro entregue por motoboy",
  SUPRIMENTO: "Suprimento de caixa",
  TROCO: "Reposição de troco",
  OUTRA_ENTRADA: "Outra entrada",
} as const;

export const CATEGORIAS_SAIDA = {
  PAGAMENTO_MOTOBOY: "Pagamento de motoboy em dinheiro",
  COMPRA_MATERIAL: "Compra de materiais",
  FORNECEDOR: "Pagamento de fornecedor",
  REEMBOLSO_CLIENTE: "Reembolso de cliente",
  RETIRADA_ADMIN: "Retirada administrativa",
  SANGRIA: "Sangria de caixa",
  ADIANTAMENTO: "Adiantamento",
  OUTRA_DESPESA: "Outra despesa",
} as const;

export type CategoriaEntrada = keyof typeof CATEGORIAS_ENTRADA;
export type CategoriaSaida = keyof typeof CATEGORIAS_SAIDA;

export const ROTULO_CATEGORIA: Record<string, string> = { ...CATEGORIAS_ENTRADA, ...CATEGORIAS_SAIDA };

/** Mensagem de divergência, no texto do pedido ("Divergência negativa de R$ 20,00. Informe o motivo."). */
export function mensagemDivergencia(divergenciaCents: number, formatar: (c: number) => string): string | null {
  if (divergenciaCents === 0) return null;
  return divergenciaCents < 0
    ? `Divergência negativa de ${formatar(-divergenciaCents)}. Informe o motivo.`
    : `Divergência positiva de ${formatar(divergenciaCents)}. Informe a origem da diferença.`;
}
