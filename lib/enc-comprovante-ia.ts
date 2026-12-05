import { parseBRL } from "@/lib/money";
import { chamarClaudeComArquivo, type ArquivoParaIA } from "@/lib/claude-visao";
import { iaEncomendasDisponivel } from "@/lib/claude-texto";
import type { DadosComprovante } from "@/lib/enc-pagamentos";

export const SCHEMA_COMPROVANTE = {
  type: "object",
  additionalProperties: false,
  required: ["legivel", "valor", "data", "hora", "pagador", "beneficiario", "banco", "chave", "idTransacao", "situacao"],
  properties: {
    legivel: { type: "boolean" },
    valor: { anyOf: [{ type: "string" }, { type: "null" }] },
    data: { anyOf: [{ type: "string" }, { type: "null" }] },
    hora: { anyOf: [{ type: "string" }, { type: "null" }] },
    pagador: { anyOf: [{ type: "string" }, { type: "null" }] },
    beneficiario: { anyOf: [{ type: "string" }, { type: "null" }] },
    banco: { anyOf: [{ type: "string" }, { type: "null" }] },
    chave: { anyOf: [{ type: "string" }, { type: "null" }] },
    idTransacao: { anyOf: [{ type: "string" }, { type: "null" }] },
    situacao: { type: "string", enum: ["CONCLUIDO", "AGENDADO", "FALHOU", "DESCONHECIDO"] },
  },
} as const;

const PROMPT = `Esta é a imagem (ou PDF) de um comprovante de pagamento (Pix ou cartão) recebido por uma confeitaria.
Copie SOMENTE o que está escrito: valor (ex.: "130,00"), data e hora (como estão escritas), nome do pagador, nome do beneficiário, banco/instituição, chave Pix, identificador/ID da transação (E2E ou autenticação) e a situação.
situacao: CONCLUIDO se diz realizado/efetuado/concluído; AGENDADO se é agendamento; FALHOU se negado/falhou; DESCONHECIDO se não dá para saber.
Se não conseguir ler algo, devolva null. Se a imagem não é um comprovante legível, legivel=false. NUNCA invente valores.`;

export type ExecutorArquivo = (p: { schema: object; prompt: string; arquivo: ArquivoParaIA }) => Promise<unknown>;

export function dadosDoComprovanteIA(raw: any): DadosComprovante {
  const s = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
  const valor = s(raw?.valor) ? parseBRL(String(raw.valor).replace(/[^\d.,]/g, "")) : null;
  let paidAt: Date | null = null;
  const d = s(raw?.data);
  const m = d ? /(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/.exec(d) : null;
  if (m) {
    const ano = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
    const h = s(raw?.hora) ? /(\d{1,2})[:h](\d{2})/.exec(String(raw.hora)) : null;
    // horário de Brasília (UTC-3)
    paidAt = new Date(Date.UTC(ano, Number(m[2]) - 1, Number(m[1]), (h ? Number(h[1]) : 12) + 3, h ? Number(h[2]) : 0));
    if (Number.isNaN(paidAt.getTime())) paidAt = null;
  }
  return {
    amountCents: valor, payerName: s(raw?.pagador), beneficiary: s(raw?.beneficiario), bank: s(raw?.banco), pixKey: s(raw?.chave), transactionId: s(raw?.idTransacao), paidAt,
    scheduled: raw?.situacao === "AGENDADO",
  };
}

/** Tenta ler o comprovante. Falha, IA desligada ou imagem ilegível NUNCA perdem o arquivo: a tela pede o preenchimento manual. */
export async function lerComprovante(arquivo: ArquivoParaIA, executor?: ExecutorArquivo | null): Promise<{ status: "OK" | "ILEGIVEL" | "INDISPONIVEL" | "DESLIGADA"; dados: DadosComprovante; bruto: unknown | null; situacao?: string }> {
  const exec = executor === undefined ? (iaEncomendasDisponivel() ? chamarClaudeComArquivo : null) : executor;
  if (!exec) return { status: "DESLIGADA", dados: {}, bruto: null };
  try {
    const bruto = (await exec({ schema: SCHEMA_COMPROVANTE, prompt: PROMPT, arquivo })) as any;
    if (!bruto?.legivel) return { status: "ILEGIVEL", dados: {}, bruto };
    return { status: "OK", dados: dadosDoComprovanteIA(bruto), bruto, situacao: bruto.situacao };
  } catch {
    return { status: "INDISPONIVEL", dados: {}, bruto: null };
  }
}
