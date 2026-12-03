// Sem imports de servidor: pode ser usado nas telas.
export const CATEGORIAS_ENTRADA = {
  PEDIDO_DINHEIRO: "Recebimento de pedido em dinheiro",
  DINHEIRO_MOTOBOY: "Dinheiro entregue por motoboy",
  SUPRIMENTO: "Suprimento de caixa",
  TROCO: "Reposição de troco",
  OUTRA_ENTRADA: "Outra entrada",
} as const;

export const CATEGORIAS_SAIDA = {
  TROCO_ENTREGA: "Troco para entrega (pedido pago em dinheiro)",
  PAGAMENTO_MOTOBOY: "Pagamento de motoboy em dinheiro",
  COMPRA_MATERIAL: "Compra de materiais",
  FORNECEDOR: "Pagamento de fornecedor",
  REEMBOLSO_CLIENTE: "Reembolso de cliente",
  RETIRADA_ADMIN: "Retirada administrativa",
  SANGRIA: "Sangria de caixa",
  ADIANTAMENTO: "Adiantamento",
  OUTRA_DESPESA: "Outra despesa",
} as const;

/** Saída normal do dia a dia: só dar troco. Todas as outras são EXCEÇÃO (justificativa maior + destaque pra Administração). */
export const SAIDA_COMUM = "TROCO_ENTREGA";
export const ehSaidaExcepcional = (m: { kind: string; category: string }) => m.kind === "SAIDA" && m.category !== SAIDA_COMUM;

/** Pagamento e adiantamento de motoboy NÃO são lançados à mão no caixa: vêm da tela Pagamentos (que já gera a saída). */
export const CATEGORIAS_AUTOMATICAS = ["PAGAMENTO_MOTOBOY", "ADIANTAMENTO"] as const;
export const CATEGORIAS_SAIDA_MANUAL = Object.fromEntries(
  Object.entries(CATEGORIAS_SAIDA).filter(([k]) => !(CATEGORIAS_AUTOMATICAS as readonly string[]).includes(k))
) as Record<string, string>;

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

export const ORIGENS_PEDIDO = { IFOOD: "iFood", SITE_PROPRIO: "Site próprio", MANUAL: "Manual" } as const;

export const TIPOS_ERRO = {
  SABOR_INCORRETO: "Cookie de sabor incorreto",
  PRODUTO_ESQUECIDO: "Produto esquecido",
  QUANTIDADE_INCORRETA: "Quantidade incorreta",
  PEDIDO_TROCADO: "Pedido trocado",
  PEDIDO_INCOMPLETO: "Pedido incompleto",
  PRODUTO_DANIFICADO: "Produto danificado",
  PROBLEMA_QUALIDADE: "Problema de qualidade",
  ERRO_ATENDIMENTO: "Erro no atendimento",
  ERRO_SEPARACAO: "Erro na separação",
  ERRO_EXPEDICAO: "Erro na expedição",
  ERRO_ENTREGA: "Erro na entrega",
  ENDERECO_INCORRETO: "Endereço incorreto",
  OUTROS: "Outros",
} as const;

export const DESTINOS_PRODUTO = {
  FICOU_COM_CLIENTE: "Ficou com o cliente",
  RETORNOU_LOJA: "Retornou para a loja",
  DESCARTADO: "Foi descartado",
  NAO_ENVIADO_ORIGINALMENTE: "Não foi enviado originalmente",
  OUTRO: "Outra situação",
} as const;

export const MOTIVOS_RETORNO = {
  BUSCAR_PEDIDO_ERRADO: "Buscar pedido entregue errado",
  RETORNAR_AO_CLIENTE: "Voltar ao endereço do cliente",
  DEVOLVER_A_LOJA: "Devolver pedido à loja",
  CLIENTE_NAO_LOCALIZADO: "Cliente não localizado",
  ENDERECO_INCORRETO: "Endereço incorreto",
  RECOLHER_PRODUTOS: "Recolher produtos",
  OUTRO: "Outro motivo",
} as const;

export const MOTIVOS_TAXA_EXTRA = {
  DESLOCAMENTO_ADICIONAL: "Deslocamento adicional",
  MUDANCA_ENDERECO: "Mudança de endereço",
  ESPERA_ADICIONAL: "Espera adicional",
  RETORNO_SOLICITADO: "Retorno solicitado",
  DISTANCIA_MAIOR: "Distância maior que a prevista",
  ENTREGA_DIVERGENTE: "Entrega divergente (valor diferente do lançado)",
  OUTRA: "Outra cobrança extraordinária",
} as const;

export const ROTULO_RESPONSABILIDADE: Record<string, string> = {
  EM_APURACAO: "Em apuração",
  CONFIRMADA: "Responsabilidade confirmada",
  DESCARTADA: "Responsabilidade descartada",
};

export const TIPOS_RECLAMACAO = {
  PRODUTO_ERRADO: "Cookie / produto errado",
  CORPO_ESTRANHO: "Cabelo ou corpo estranho no produto",
  QUALIDADE: "Problema de qualidade",
  ATRASO: "Atraso na entrega",
  ATENDIMENTO: "Atendimento",
  EMBALAGEM: "Embalagem / produto danificado",
  OUTRA: "Outra reclamação",
} as const;
export const RESOLUCAO_RECLAMACAO = { SOLUCIONADO: "Solucionado", NAO_SOLUCIONADO: "Não solucionado" } as const;
export const HUMOR_CLIENTE = { TRANQUILO: "Cliente ficou tranquilo", CHATEADO: "Cliente ficou chateado" } as const;
