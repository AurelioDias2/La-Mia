import { chamarClaudeComImagem, textoOuNulo, type ExecutorIA, registrarFalhaIA } from "@/lib/claude-visao";
import { parseBRL } from "@/lib/money";
import { CAMPOS_COMANDA, ROTULO_CAMPO, type CampoComanda } from "@/lib/comanda-campos";

export { CAMPOS_COMANDA, ROTULO_CAMPO };
export type { CampoComanda };


export type LeituraComanda = {
  status: "LIDO" | "PARCIAL" | "FALHOU";
  /** Valores lidos; null quando não estava legível. A taxa já vem em centavos. */
  campos: {
    orderNumber: string | null;
    customerName: string | null;
    address: string | null;
    neighborhood: string | null;
    ifoodFeeCents: number | null;
    dateTime: string | null;
  };
  /** Texto do canal impresso na comanda (ex: "MENUDINO APPSITE", "iFood"), se houver. */
  canal?: string | null;
  /** Origem deduzida do canal, de forma determinística (não vem da IA). */
  origemSugerida?: "IFOOD" | "SITE_PROPRIO" | null;
  /** Campos que a IA não conseguiu ler (a tela avisa um por um). */
  naoLidos: CampoComanda[];
  qualidadeFoto: "boa" | "ruim" | null;
  /** Só quando FALHOU: por quê (sem detalhes técnicos pro usuário). */
  motivoFalha?: string;
};

const SCHEMA = {
  type: "object",
  properties: {
    orderNumber: textoOuNulo,
    customerName: textoOuNulo,
    address: textoOuNulo,
    neighborhood: textoOuNulo,
    ifoodFee: textoOuNulo,
    dateTime: textoOuNulo,
    channel: textoOuNulo,
    photoQuality: { type: "string", enum: ["boa", "ruim"] },
  },
  required: ["orderNumber", "customerName", "address", "neighborhood", "ifoodFee", "dateTime", "channel", "photoQuality"],
  additionalProperties: false,
} as const;

const PROMPT = `Esta é a foto de uma comanda de entrega de uma padaria/confeitaria. Pode ser de um pedido do iFood ou do site próprio da loja (impressa pelo sistema "Menudino", linha "Pedido N.: 12345 - MENUDINO APPSITE").
Leia somente o que está escrito e legível e devolva no formato pedido:
- orderNumber: número do pedido, como impresso (no site próprio é o valor depois de "Pedido N.:"; no iFood é o valor depois de "PEDIDO:", ex: "#3085" → "3085"). NÃO use "Localizador", "ID", "Código de coleta" nem telefones.
- customerName: nome do cliente (não os telefones).
- address: rua, número e complemento da entrega, SEM o bairro e SEM a cidade (no iFood: linhas "Endereço" e "Comp").
- neighborhood: bairro da entrega. Se não houver campo de bairro, ele costuma vir no endereço, logo antes da cidade (ex: "Renascenca, Sao Luis" → "Renascenca").
- ifoodFee: valor da ENTREGA cobrado do cliente, exatamente como impresso (no iFood "taxa de entrega"; no site próprio a linha "+ ENTREGA"). NÃO é o subtotal, o "TOTAL" nem o "TOTAL A PAGAR". O papel às vezes corta o último dígito: transcreva como está impresso (ex: "7,5"), sem completar.
- dateTime: data e horário em que o pedido foi feito (no site próprio, "ABERTO EM"; no iFood, "Data:"; NÃO use "IMPRESSO EM" nem "Entrega prevista").
- channel: texto que identifica a origem do pedido na comanda (ex: "MENUDINO APPSITE", "iFood"), ou null se não aparecer. "Entrega Propria" é o modo de entrega, não o canal.
- photoQuality: "boa" se a comanda está nítida o suficiente para ler, "ruim" se está borrada, cortada ou escura.

Atenção: em fotos do iFood o rodapé com os valores costuma estar cortado — nesse caso ifoodFee é null (não é erro).
Regras: se um campo não estiver legível ou não existir na comanda, use null. NUNCA invente, complete nem deduza informação que não está visível.`;

type Executor = ExecutorIA;

/** Chamada real à API (servidor apenas). */
const chamarClaude: Executor = (imagem) => chamarClaudeComImagem({ schema: SCHEMA, prompt: PROMPT, imagem });

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Deduz a origem a partir do texto do canal. Determinístico: a IA só transcreve o texto. */
export function origemDoCanal(canal: string | null | undefined): "IFOOD" | "SITE_PROPRIO" | null {
  if (!canal) return null;
  if (/ifood/i.test(canal)) return "IFOOD";
  if (/app\s*site|menudino|site/i.test(canal)) return "SITE_PROPRIO";
  return null;
}

/** Valida/normaliza o que a IA devolveu. Qualquer coisa estranha vira "não lido" — nunca confiamos às cegas. */
export function interpretarResposta(bruto: unknown): LeituraComanda {
  const r = (bruto && typeof bruto === "object" ? bruto : {}) as Record<string, unknown>;
  const taxaTexto = texto(r.ifoodFee);
  const taxaCents = taxaTexto ? parseBRL(taxaTexto) : null;

  const canal = texto(r.channel);
  const campos = {
    orderNumber: texto(r.orderNumber),
    customerName: texto(r.customerName),
    address: texto(r.address),
    neighborhood: texto(r.neighborhood),
    ifoodFeeCents: taxaCents,
    dateTime: texto(r.dateTime),
  };
  const naoLidos: CampoComanda[] = [];
  if (!campos.orderNumber) naoLidos.push("orderNumber");
  if (!campos.customerName) naoLidos.push("customerName");
  if (!campos.address) naoLidos.push("address");
  if (!campos.neighborhood) naoLidos.push("neighborhood");
  if (campos.ifoodFeeCents === null) naoLidos.push("ifoodFee");
  if (!campos.dateTime) naoLidos.push("dateTime");

  const qualidadeFoto = r.photoQuality === "boa" || r.photoQuality === "ruim" ? r.photoQuality : null;
  const status = naoLidos.length === CAMPOS_COMANDA.length ? "FALHOU" : naoLidos.length === 0 ? "LIDO" : "PARCIAL";
  return { status, campos, canal, origemSugerida: origemDoCanal(canal), naoLidos, qualidadeFoto, ...(status === "FALHOU" ? { motivoFalha: "Nada legível na foto." } : {}) };
}

const FALHA: LeituraComanda = {
  status: "FALHOU",
  campos: { orderNumber: null, customerName: null, address: null, neighborhood: null, ifoodFeeCents: null, dateTime: null },
  naoLidos: [...CAMPOS_COMANDA],
  qualidadeFoto: null,
  motivoFalha: "Não foi possível ler a foto automaticamente.",
};

/**
 * Lê a comanda. NUNCA lança: se a IA falhar (sem chave, fora do ar, foto ruim,
 * resposta estranha), devolve FALHOU e a tela segue pro preenchimento manual —
 * a falha da IA nunca impede o registro.
 */
export async function lerComanda(
  imagem: { base64: string; mimeType: "image/jpeg" | "image/png" | "image/webp" },
  executor: Executor = chamarClaude
): Promise<LeituraComanda> {
  if (executor === chamarClaude && !process.env.ANTHROPIC_API_KEY) {
    return { ...FALHA, motivoFalha: "Leitura automática indisponível no momento." };
  }
  try {
    return interpretarResposta(await executor(imagem));
  } catch (e) {
    registrarFalhaIA("comanda", e);
    return FALHA;
  }
}
