// Sem imports de servidor: usado pelas telas e pelo módulo da IA.
import { formatBRL } from "@/lib/money";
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
  if (codigo.startsWith("TAXA_LIDA_DIFERENTE:")) {
    const [, digitada, lida] = codigo.split(":").map(Number);
    const dif = digitada - lida;
    return `Taxa digitada ${formatBRL(digitada)} diferente da lida na foto (${formatBRL(lida)}): ${formatBRL(Math.abs(dif))} a ${dif > 0 ? "mais" : "menos"}`;
  }
  if (codigo.startsWith("POSSIVEL_DUPLICIDADE:")) return `Possível duplicidade: a foto parece ser do pedido ${codigo.split(":")[1]}, que já foi lançado hoje`;
  if (codigo.startsWith("VALOR_DIVERGENTE_FOTO:")) {
    const [, digitado, foto] = codigo.split(":").map(Number);
    const dif = digitado - foto;
    return `Valor informado ${formatBRL(digitado)} diverge da foto (${formatBRL(foto)}): ${formatBRL(Math.abs(dif))} a ${dif > 0 ? "mais" : "menos"}`;
  }
  if (codigo.startsWith("VALOR_ALTERADO_ADM:")) {
    const [, antes, depois] = codigo.split(":").map(Number);
    return `Valor alterado pela Administração: ${antes < 0 ? "sem valor" : formatBRL(antes)} → ${formatBRL(depois)}`;
  }
  if (codigo.startsWith("MOTOBOY_TROCADO_ADM:")) return "Entrega passada pra outro motoboy pela Administração";
  const [base, detalhe] = codigo.split(":");
  if (detalhe && base === "QUANTIDADE_MAIOR_QUE_NA_COMANDA") return `Quantidade informada de "${detalhe}" é maior que a da comanda`;
  if (detalhe && base === "PRECO_NAO_INFORMADO") return `Sem valor unitário de "${detalhe}"`;
  if (detalhe && base === "PRODUTO_NAO_ENCONTRADO_NA_COMANDA") return `"${detalhe}" não foi encontrado na comanda lida; valor digitado`;
  if (codigo.startsWith("CAMPO_NAO_LIDO:")) {
    const campo = codigo.split(":")[1] as CampoComanda;
    return `A IA não leu ${ROTULO_CAMPO[campo] ?? campo}; foi preenchido manualmente`;
  }
  const mapa: Record<string, string> = {
    NOVO_REENVIO: "Reenvio novo, aguardando conferência da Administração",
    LEITURA_FALHOU: "Não foi possível ler a foto da comanda; confira a foto",
    AJUSTE_SOLICITADO: "A Administração pediu um ajuste",
    IA_FALHOU: "Leitura automática falhou; tudo preenchido manualmente",
    IA_NAO_TENTADA: "Leitura automática não foi feita",
    PARECE_SITE_PROPRIO: "A comanda parece ser do site próprio, mas foi lançada como iFood (risco de contar em dobro)",
    FOTO_RUIM: "Foto com baixa qualidade",
    BAIRRO_DIVERGENTE: "Bairro da foto diferente do bairro informado",
    BAIRRO_NAO_CADASTRADO: "Bairro fora da tabela de taxas",
    TAXA_PROVISORIA: "Taxa interna provisória, a revisar",
    TAXA_INTERNA_PENDENTE: "Taxa interna ainda não definida",
    TAXA_IFOOD_NAO_INFORMADA: "Taxa do iFood não informada",
    TAXA_DIFERENTE_DA_TABELA: "Valor diferente da taxa da tabela",
    PRECO_COM_DESCONTO_OU_COMBO: "Comanda com desconto/combo: preço por produto pode não ser exato",
    TAXA_COMANDA_NAO_INFORMADA: "Valor da entrega da comanda não informado",
    POSSIVEL_DUPLICIDADE: "Já existe outra ocorrência ativa com esse pedido hoje",
    PEDIDO_ORIGINAL_NAO_LOCALIZADO: "Pedido original não localizado nos lançamentos de hoje",
    VALOR_DIFERENTE_DO_SOLICITADO: "Valor registrado diferente do que o motoboy pediu",
    VALOR_REGISTRADO_MAIOR_QUE_PEDIDO: "Valor registrado maior que o pedido pelo motoboy",
    SEM_NUMERO: "Sem número do pedido (não dá pra checar duplicidade)",
  };
  return mapa[codigo] ?? codigo;
}
