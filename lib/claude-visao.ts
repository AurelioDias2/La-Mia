import Anthropic from "@anthropic-ai/sdk";

export type ImagemParaIA = { base64: string; mimeType: "image/jpeg" | "image/png" | "image/webp" };
export type ExecutorIA = (imagem: ImagemParaIA) => Promise<unknown>;

/** Lê uma imagem com Claude e devolve o JSON no schema dado. Só no servidor (a chave nunca vai pro navegador). */
export async function chamarClaudeComImagem(p: { schema: object; prompt: string; imagem: ImagemParaIA }): Promise<unknown> {
  const client = new Anthropic(); // ANTHROPIC_API_KEY do ambiente
  const resp = await client.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 4000,
    // Extração: esforço baixo mantém barato e rápido.
    output_config: { effort: "low", format: { type: "json_schema", schema: p.schema as any } },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: p.imagem.mimeType, data: p.imagem.base64 } },
          { type: "text", text: p.prompt },
        ],
      },
    ],
  });
  if (resp.stop_reason === "refusal") throw new Error("recusado");
  if (resp.stop_reason === "max_tokens") throw new Error("resposta cortada");
  const texto = resp.content.find((b) => b.type === "text");
  if (!texto || texto.type !== "text") throw new Error("sem resposta");
  return JSON.parse(texto.text);
}

export const textoOuNulo = { anyOf: [{ type: "string" }, { type: "null" }] } as const;

export type ArquivoParaIA = { base64: string; mimeType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf" };
/** Igual à de imagem, mas aceita PDF (documento). Usada na leitura de nota fiscal. */
export async function chamarClaudeComArquivo(p: { schema: object; prompt: string; arquivo: ArquivoParaIA }): Promise<unknown> {
  const client = new Anthropic();
  const bloco = p.arquivo.mimeType === "application/pdf"
    ? ({ type: "document", source: { type: "base64", media_type: "application/pdf", data: p.arquivo.base64 } } as const)
    : ({ type: "image", source: { type: "base64", media_type: p.arquivo.mimeType, data: p.arquivo.base64 } } as const);
  const resp = await client.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 8000,
    output_config: { effort: "low", format: { type: "json_schema", schema: p.schema as any } },
    messages: [{ role: "user", content: [bloco, { type: "text", text: p.prompt }] }],
  });
  if (resp.stop_reason === "refusal") throw new Error("recusado");
  if (resp.stop_reason === "max_tokens") throw new Error("resposta cortada");
  const texto = resp.content.find((b) => b.type === "text");
  if (!texto || texto.type !== "text") throw new Error("sem resposta");
  return JSON.parse(texto.text);
}

/** Anota no registro do servidor POR QUE a leitura por IA falhou (nunca a chave nem a foto). A tela segue manual. */
export function registrarFalhaIA(onde: string, e: unknown) {
  const x = e as { status?: number; name?: string; message?: string; error?: { error?: { type?: string; message?: string } } };
  const detalhe = x?.error?.error?.message ?? x?.message ?? String(e);
  console.error(`[leitura-ia] falhou em ${onde}: ${x?.name ?? "Erro"} status=${x?.status ?? "-"} tipo=${x?.error?.error?.type ?? "-"} ${String(detalhe).slice(0, 300)}`);
}
