import { parseBRL } from "@/lib/money";
import { chamarClaudeComImagem, textoOuNulo, type ExecutorIA, type ImagemParaIA, registrarFalhaIA } from "@/lib/claude-visao";

/** O que a IA enxergou na foto do relatório do site próprio (Consumer/Menudino) que o motoboy mostra no fechamento. */
export type LeituraRelatorioSite = {
  status: "LIDO" | "PARCIAL" | "FALHOU";
  entregas: number | null;
  totalCents: number | null;
  /** O total estava impresso no relatório (senão a IA somou as linhas). */
  totalImpresso: boolean | null;
  motoboy: string | null;
  qualidadeFoto: "boa" | "ruim" | null;
  motivoFalha?: string;
};

const SCHEMA = {
  type: "object",
  properties: {
    deliveryCount: { anyOf: [{ type: "integer" }, { type: "null" }] },
    totalFees: textoOuNulo,
    totalWasPrinted: { type: "boolean" },
    courierName: textoOuNulo,
    photoQuality: { type: "string", enum: ["boa", "ruim"] },
  },
  required: ["deliveryCount", "totalFees", "totalWasPrinted", "courierName", "photoQuality"],
  additionalProperties: false,
} as const;

const PROMPT = `Esta é a foto do relatório de entregas de UM motoboy no sistema do site próprio de uma loja (Consumer / Menudino), mostrado no fim do dia.
Leia:
- deliveryCount: quantas entregas o relatório mostra (número impresso, ou a contagem das linhas de pedidos), ou null se não der pra saber.
- totalFees: o valor TOTAL das taxas de entrega que o motoboy fez, como impresso (ex: "R$ 52,00"). Se o relatório não imprime um total, some as taxas de entrega de cada linha e informe a soma. null se não estiver legível.
- totalWasPrinted: true se o total estava impresso no relatório; false se você somou as linhas.
- courierName: nome do motoboy se aparecer, ou null.
- photoQuality: "boa" se está nítida, "ruim" se borrada, cortada ou escura.
Regras: NUNCA invente números que não estejam visíveis; use null para o que não for legível. Não confunda o total de vendas dos pedidos (valor dos produtos) com o total das TAXAS DE ENTREGA.`;

const chamarClaude: ExecutorIA = (imagem) => chamarClaudeComImagem({ schema: SCHEMA, prompt: PROMPT, imagem });

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export function interpretarRelatorioSite(bruto: unknown): LeituraRelatorioSite {
  const r = (bruto && typeof bruto === "object" ? bruto : {}) as Record<string, unknown>;
  const entregas = typeof r.deliveryCount === "number" && Number.isInteger(r.deliveryCount) && r.deliveryCount >= 0 ? r.deliveryCount : null;
  const total = texto(r.totalFees) ? parseBRL(texto(r.totalFees)!) : null;
  const qualidade = r.photoQuality === "boa" || r.photoQuality === "ruim" ? r.photoQuality : null;
  const status = entregas === null && total === null ? "FALHOU" : entregas === null || total === null ? "PARCIAL" : "LIDO";
  return {
    status, entregas, totalCents: total, totalImpresso: typeof r.totalWasPrinted === "boolean" ? r.totalWasPrinted : null, motoboy: texto(r.courierName), qualidadeFoto: qualidade,
    ...(status === "FALHOU" ? { motivoFalha: "Não consegui ler o relatório nessa foto." } : {}),
  };
}

const FALHA: LeituraRelatorioSite = { status: "FALHOU", entregas: null, totalCents: null, totalImpresso: null, motoboy: null, qualidadeFoto: null, motivoFalha: "Não foi possível ler a foto automaticamente." };

/** Nunca lança: se a IA falhar, o relatório mostra "não lida" e a foto continua valendo como prova. */
export async function lerRelatorioSite(imagem: ImagemParaIA, executor: ExecutorIA = chamarClaude): Promise<LeituraRelatorioSite> {
  if (executor === chamarClaude && !process.env.ANTHROPIC_API_KEY) return { ...FALHA, motivoFalha: "Leitura automática indisponível no momento." };
  try {
    return interpretarRelatorioSite(await executor(imagem));
  } catch (e) {
    registrarFalhaIA("relatorio-site", e);
    return FALHA;
  }
}

export type ConferenciaSite = {
  estado: "CONFERE" | "DIFERENTE" | "NAO_LIDO" | "SEM_FOTO";
  /** digitado − lido (centavos); positivo = digitou a mais que a foto. */
  diferencaCents: number | null;
  diferencaEntregas: number | null;
  leitura: LeituraRelatorioSite | null;
};

/** Compara o que foi digitado no fechamento com o que a IA leu na foto. */
export function conferirRelatorioSite(digitado: { count: number; cents: number; temFoto: boolean }, leitura: LeituraRelatorioSite | null): ConferenciaSite {
  if (!digitado.temFoto) return { estado: "SEM_FOTO", diferencaCents: null, diferencaEntregas: null, leitura: null };
  if (!leitura || leitura.totalCents === null) return { estado: "NAO_LIDO", diferencaCents: null, diferencaEntregas: null, leitura };
  const dc = digitado.cents - leitura.totalCents;
  const de = leitura.entregas === null ? null : digitado.count - leitura.entregas;
  return { estado: dc === 0 && (de === null || de === 0) ? "CONFERE" : "DIFERENTE", diferencaCents: dc, diferencaEntregas: de, leitura };
}
