import { chamarClaudeComArquivo, textoOuNulo, type ArquivoParaIA, registrarFalhaIA } from "@/lib/claude-visao";
import { iaLigada } from "@/lib/ia-config";
import { lerQuantidade } from "@/lib/estoque-unidades";
import { parseBRL } from "@/lib/money";
import type { NotaLida } from "@/lib/estoque-nota-tipos";

export const MSG_FALHA_LEITURA = "Não consegui ler tudo com segurança. Confira ou preencha manualmente.";

const SCHEMA = {
  type: "object",
  properties: {
    supplierName: textoOuNulo, supplierCnpj: textoOuNulo, number: textoOuNulo, series: textoOuNulo, accessKey: textoOuNulo,
    issuedAt: textoOuNulo, total: textoOuNulo, freight: textoOuNulo, discount: textoOuNulo,
    uncertainFields: { type: "array", items: { type: "string" } },
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          description: { type: "string" }, supplierCode: textoOuNulo, ean: textoOuNulo, quantity: textoOuNulo, unit: textoOuNulo, unitPrice: textoOuNulo, lineTotal: textoOuNulo,
          lotCode: textoOuNulo, lotExpiry: textoOuNulo, uncertain: { type: "boolean" },
        },
        required: ["description", "supplierCode", "ean", "quantity", "unit", "unitPrice", "lineTotal", "lotCode", "lotExpiry", "uncertain"],
        additionalProperties: false,
      },
    },
  },
  required: ["supplierName", "supplierCnpj", "number", "series", "accessKey", "issuedAt", "total", "freight", "discount", "uncertainFields", "lines"],
  additionalProperties: false,
} as const;

const PROMPT = `Este é um documento de compra (nota fiscal / DANFE / cupom) de uma confeitaria brasileira. Extraia o cabeçalho e TODAS as linhas de produtos.
Cabeçalho: supplierName (emitente), supplierCnpj (só dígitos), number (número da nota), series, accessKey (chave de acesso de 44 dígitos, só dígitos), issuedAt (data de emissão no formato AAAA-MM-DD), total (valor total da nota), freight (frete), discount (desconto).
Linhas: description (como impresso), supplierCode (código do produto do fornecedor), ean (código de barras se houver), quantity (quantidade comercial), unit (unidade: KG, UN, CX, SC, L...), unitPrice (valor unitário), lineTotal (valor total da linha), lotCode e lotExpiry (lote e validade AAAA-MM-DD, se impressos), uncertain (true se não tiver certeza de algum campo da linha).
uncertainFields: nomes dos campos do cabeçalho de que você NÃO tem certeza (ex: "total", "issuedAt").
Valores monetários e quantidades como texto, do jeito impresso (ex: "1.234,56"). Use null para o que não estiver legível. NUNCA invente valores nem deduza o que não está visível.`;

const dia = (t: string | null | undefined) => (t && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null);
const reais = (t: string | null | undefined) => (t ? parseBRL(t) : null);

export type ExecutorNota = (arquivo: ArquivoParaIA) => Promise<unknown>;

/**
 * Lê foto/PDF de nota com Claude. Desligada por padrão (precisa LEITURA_IA_ATIVA=true e ANTHROPIC_API_KEY): nesse caso,
 * ou se falhar, devolve FALHOU com a mensagem do sistema — a nota segue pra digitação manual, sem inventar nada.
 */
export async function lerNotaComIA(arquivo: ArquivoParaIA, executor?: ExecutorNota): Promise<{ lida: NotaLida | null; readStatus: "LIDO" | "PARCIAL" | "FALHOU"; mensagem?: string }> {
  if (!executor && (!iaLigada() || !process.env.ANTHROPIC_API_KEY)) {
    return { lida: null, readStatus: "FALHOU", mensagem: "A leitura automática não está ligada neste ambiente. Preencha manualmente (o arquivo fica guardado como prova)." };
  }
  let bruto: any;
  try {
    bruto = executor ? await executor(arquivo) : await chamarClaudeComArquivo({ schema: SCHEMA, prompt: PROMPT, arquivo });
  } catch (e) {
    registrarFalhaIA("nota", e);
    return { lida: null, readStatus: "FALHOU", mensagem: MSG_FALHA_LEITURA };
  }
  const linhas = (Array.isArray(bruto?.lines) ? bruto.lines : []).filter((l: any) => l?.description?.trim());
  if (!linhas.length) return { lida: null, readStatus: "FALHOU", mensagem: MSG_FALHA_LEITURA };
  let duvida = false;
  const lida: NotaLida = {
    supplierName: bruto.supplierName ?? null, supplierCnpj: bruto.supplierCnpj ? String(bruto.supplierCnpj).replace(/\D/g, "") : null, number: bruto.number ?? null, series: bruto.series ?? null,
    accessKey: bruto.accessKey && String(bruto.accessKey).replace(/\D/g, "").length === 44 ? String(bruto.accessKey).replace(/\D/g, "") : null,
    issuedAt: dia(bruto.issuedAt), totalCents: reais(bruto.total), freightCents: reais(bruto.freight), discountCents: reais(bruto.discount),
    lowConfidence: Array.isArray(bruto.uncertainFields) ? bruto.uncertainFields.map(String) : [],
    linhas: linhas.map((l: any) => {
      const q = lerQuantidade(l.quantity);
      const incerta = !!l.uncertain || !q || q.lte(0);
      if (incerta) duvida = true;
      return {
        description: String(l.description).trim(), supplierCode: l.supplierCode ?? null, ean: l.ean ? String(l.ean).replace(/\D/g, "") || null : null,
        quantity: (q ?? lerQuantidade("0")!).toString(), unit: l.unit ? String(l.unit).toUpperCase() : null, unitPriceCents: reais(l.unitPrice), totalCents: reais(l.lineTotal),
        lots: l.lotCode && dia(l.lotExpiry) && q ? [{ code: String(l.lotCode), expiresAt: dia(l.lotExpiry)!, quantity: q.toString() }] : [],
        lowConfidence: incerta ? ["linha"] : [],
      };
    }),
  };
  if ((lida.lowConfidence?.length ?? 0) > 0) duvida = true;
  return { lida, readStatus: duvida ? "PARCIAL" : "LIDO", mensagem: duvida ? MSG_FALHA_LEITURA : undefined };
}
