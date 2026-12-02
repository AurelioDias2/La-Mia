// Sem imports de servidor: usado pelas telas e pelo módulo da IA.
export const CAMPOS_COMANDA = ["orderNumber", "customerName", "address", "neighborhood", "ifoodFee", "dateTime"] as const;
export type CampoComanda = (typeof CAMPOS_COMANDA)[number];

export const ROTULO_CAMPO: Record<CampoComanda, string> = {
  orderNumber: "número do pedido",
  customerName: "nome do cliente",
  address: "endereço",
  neighborhood: "bairro",
  ifoodFee: "valor da taxa do iFood",
  dateTime: "data e horário",
};

/** Por que um pedido ficou pendente de conferência, em português claro. */
export function rotuloMotivo(codigo: string): string {
  if (codigo.startsWith("CAMPO_NAO_LIDO:")) {
    const campo = codigo.split(":")[1] as CampoComanda;
    return `A IA não leu ${ROTULO_CAMPO[campo] ?? campo}; foi preenchido manualmente`;
  }
  const mapa: Record<string, string> = {
    IA_FALHOU: "Leitura automática falhou; tudo preenchido manualmente",
    IA_NAO_TENTADA: "Leitura automática não foi feita",
    FOTO_RUIM: "Foto com baixa qualidade",
    BAIRRO_DIVERGENTE: "Bairro da foto diferente do bairro informado",
    BAIRRO_NAO_CADASTRADO: "Bairro fora da tabela de taxas",
    TAXA_PROVISORIA: "Taxa interna provisória, a revisar",
    TAXA_INTERNA_PENDENTE: "Taxa interna ainda não definida",
    TAXA_IFOOD_NAO_INFORMADA: "Taxa do iFood não informada",
    TAXA_DIFERENTE_DA_TABELA: "Valor diferente da taxa da tabela",
    SEM_NUMERO: "Sem número do pedido (não dá pra checar duplicidade)",
  };
  return mapa[codigo] ?? codigo;
}
