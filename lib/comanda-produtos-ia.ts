import { parseBRL } from "@/lib/money";
import { chamarClaudeComImagem, textoOuNulo, type ExecutorIA, type ImagemParaIA } from "@/lib/claude-visao";

export type ItemComanda = {
  nome: string;
  qtd: number;
  unitCents: number | null;
  totalCents: number | null;
  /** O unitário foi calculado (total ÷ quantidade), não lido direto. */
  derivado: boolean;
};

export type LeituraProdutos = {
  status: "LIDO" | "PARCIAL" | "FALHOU";
  itens: ItemComanda[];
  taxaEntregaCents: number | null;
  numeroPedido: string | null;
  cliente: string | null;
  /** Há desconto/combo: o preço por produto pode não ser confiável. */
  descontoOuCombo: boolean;
  qualidadeFoto: "boa" | "ruim" | null;
  motivoFalha?: string;
};

const SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          quantity: { type: "integer" },
          unitPrice: textoOuNulo,
          lineTotal: textoOuNulo,
        },
        required: ["name", "quantity", "unitPrice", "lineTotal"],
        additionalProperties: false,
      },
    },
    deliveryFee: textoOuNulo,
    orderNumber: textoOuNulo,
    customerName: textoOuNulo,
    hasDiscountOrCombo: { type: "boolean" },
    photoQuality: { type: "string", enum: ["boa", "ruim"] },
  },
  required: ["items", "deliveryFee", "orderNumber", "customerName", "hasDiscountOrCombo", "photoQuality"],
  additionalProperties: false,
} as const;

const PROMPT = `Esta é a foto de uma comanda (pedido) de uma padaria/confeitaria que vende cookies, reimpressa para registrar um pedido enviado errado.
Liste TODOS os produtos da comanda, uma linha por produto, e leia:
- name: nome do produto como impresso (ex: "Red Ninho").
- quantity: quantidade da linha.
- unitPrice: valor unitário como impresso (ex: "R$ 16,00"), ou null se a comanda não mostra.
- lineTotal: valor total da linha como impresso, ou null se não mostra.
Leia também:
- deliveryFee: valor da taxa/frete de entrega como impresso, ou null.
- orderNumber e customerName, ou null.
- hasDiscountOrCombo: true se houver desconto, cupom, combo ou promoção que impeça saber o preço de cada produto com segurança.
- photoQuality: "boa" se está nítida, "ruim" se borrada, cortada ou escura.
Regras: use null para o que não estiver legível. NUNCA invente nem deduza preços ou quantidades que não estejam visíveis.`;

const chamarClaude: ExecutorIA = (imagem) => chamarClaudeComImagem({ schema: SCHEMA, prompt: PROMPT, imagem });

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Normaliza a resposta; qualquer coisa estranha vira "não lido". Preço unitário só é derivado quando é exato (total ÷ qtd inteiro). */
export function interpretarProdutos(bruto: unknown): LeituraProdutos {
  const r = (bruto && typeof bruto === "object" ? bruto : {}) as Record<string, unknown>;
  const itens: ItemComanda[] = [];
  if (Array.isArray(r.items)) {
    for (const it of r.items) {
      if (!it || typeof it !== "object") continue;
      const o = it as Record<string, unknown>;
      const nome = texto(o.name);
      const qtd = typeof o.quantity === "number" && Number.isInteger(o.quantity) && o.quantity > 0 ? o.quantity : null;
      if (!nome || qtd === null) continue;
      let unit = texto(o.unitPrice) ? parseBRL(texto(o.unitPrice)!) : null;
      const total = texto(o.lineTotal) ? parseBRL(texto(o.lineTotal)!) : null;
      let derivado = false;
      if (unit === null && total !== null && total % qtd === 0) {
        unit = total / qtd;
        derivado = true;
      }
      itens.push({ nome, qtd, unitCents: unit, totalCents: total ?? (unit !== null ? unit * qtd : null), derivado });
    }
  }
  const taxa = texto(r.deliveryFee) ? parseBRL(texto(r.deliveryFee)!) : null;
  const qualidade = r.photoQuality === "boa" || r.photoQuality === "ruim" ? r.photoQuality : null;
  const status = itens.length === 0 ? "FALHOU" : itens.some((i) => i.unitCents === null) || taxa === null ? "PARCIAL" : "LIDO";
  return {
    status, itens, taxaEntregaCents: taxa, numeroPedido: texto(r.orderNumber), cliente: texto(r.customerName),
    descontoOuCombo: r.hasDiscountOrCombo === true, qualidadeFoto: qualidade,
    ...(status === "FALHOU" ? { motivoFalha: "Nenhum produto legível na foto." } : {}),
  };
}

const FALHA: LeituraProdutos = {
  status: "FALHOU", itens: [], taxaEntregaCents: null, numeroPedido: null, cliente: null, descontoOuCombo: false,
  qualidadeFoto: null, motivoFalha: "Não foi possível ler a foto automaticamente.",
};

/** Nunca lança: se a IA falhar, a tela segue pro modo manual (a foto continua obrigatória). */
export async function lerProdutosComanda(imagem: ImagemParaIA, executor: ExecutorIA = chamarClaude): Promise<LeituraProdutos> {
  if (executor === chamarClaude && !process.env.ANTHROPIC_API_KEY) {
    return { ...FALHA, motivoFalha: "Leitura automática indisponível no momento." };
  }
  try {
    return interpretarProdutos(await executor(imagem));
  } catch {
    return FALHA;
  }
}
