import Anthropic from "@anthropic-ai/sdk";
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
  /** Campos que a IA não conseguiu ler (a tela avisa um por um). */
  naoLidos: CampoComanda[];
  qualidadeFoto: "boa" | "ruim" | null;
  /** Só quando FALHOU: por quê (sem detalhes técnicos pro usuário). */
  motivoFalha?: string;
};

// "texto ou null" na forma documentada pra saída estruturada (anyOf).
const textoOuNulo = { anyOf: [{ type: "string" }, { type: "null" }] } as const;

const SCHEMA = {
  type: "object",
  properties: {
    orderNumber: textoOuNulo,
    customerName: textoOuNulo,
    address: textoOuNulo,
    neighborhood: textoOuNulo,
    ifoodFee: textoOuNulo,
    dateTime: textoOuNulo,
    photoQuality: { type: "string", enum: ["boa", "ruim"] },
  },
  required: ["orderNumber", "customerName", "address", "neighborhood", "ifoodFee", "dateTime", "photoQuality"],
  additionalProperties: false,
} as const;

const PROMPT = `Esta é a foto de uma comanda de entrega do iFood de uma padaria/confeitaria.
Leia somente o que está escrito e legível e devolva no formato pedido:
- orderNumber: número/código do pedido, como impresso.
- customerName: nome do cliente.
- address: endereço de entrega (rua, número, complemento), sem o bairro se vier separado.
- neighborhood: bairro da entrega.
- ifoodFee: valor da taxa de entrega cobrada no iFood, como impresso (ex: "R$ 10,00"). NÃO é o total do pedido nem o valor dos produtos.
- dateTime: data e horário do pedido, como impresso.
- photoQuality: "boa" se a comanda está nítida, "ruim" se está borrada, cortada ou escura.

Regras: se um campo não estiver legível ou não existir na comanda, use null. NUNCA invente, complete nem deduza informação que não está visível.`;

type Executor = (imagem: { base64: string; mimeType: "image/jpeg" | "image/png" | "image/webp" }) => Promise<unknown>;

/** Chamada real à API (servidor apenas — a chave nunca vai pro navegador). */
const chamarClaude: Executor = async ({ base64, mimeType }) => {
  const client = new Anthropic(); // lê ANTHROPIC_API_KEY do ambiente
  const resp = await client.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 4000,
    // Extração simples: esforço baixo mantém barato e rápido.
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA as any } },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mimeType, data: base64 } },
          { type: "text", text: PROMPT },
        ],
      },
    ],
  });
  if (resp.stop_reason === "refusal") throw new Error("recusado");
  if (resp.stop_reason === "max_tokens") throw new Error("resposta cortada");
  const texto = resp.content.find((b) => b.type === "text");
  if (!texto || texto.type !== "text") throw new Error("sem resposta");
  return JSON.parse(texto.text);
};

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Valida/normaliza o que a IA devolveu. Qualquer coisa estranha vira "não lido" — nunca confiamos às cegas. */
export function interpretarResposta(bruto: unknown): LeituraComanda {
  const r = (bruto && typeof bruto === "object" ? bruto : {}) as Record<string, unknown>;
  const taxaTexto = texto(r.ifoodFee);
  const taxaCents = taxaTexto ? parseBRL(taxaTexto) : null;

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
  return { status, campos, naoLidos, qualidadeFoto, ...(status === "FALHOU" ? { motivoFalha: "Nada legível na foto." } : {}) };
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
  } catch {
    return FALHA;
  }
}
