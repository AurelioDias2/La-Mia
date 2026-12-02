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
