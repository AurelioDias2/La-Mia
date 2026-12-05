import Anthropic from "@anthropic-ai/sdk";

/** Lê um TEXTO com Claude e devolve o JSON no schema dado. Só no servidor (a chave nunca vai pro navegador). */
export async function chamarClaudeComTexto(p: { schema: object; prompt: string; texto: string }): Promise<unknown> {
  const client = new Anthropic(); // ANTHROPIC_API_KEY do ambiente
  const resp = await client.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 4000,
    output_config: { effort: "low", format: { type: "json_schema", schema: p.schema as any } },
    messages: [{ role: "user", content: `${p.prompt}\n\n--- MENSAGEM DO CLIENTE ---\n${p.texto}\n--- FIM ---` }],
  });
  if (resp.stop_reason === "refusal") throw new Error("recusado");
  if (resp.stop_reason === "max_tokens") throw new Error("resposta cortada");
  const t = resp.content.find((b) => b.type === "text");
  if (!t || t.type !== "text") throw new Error("sem resposta");
  return JSON.parse(t.text);
}

/** IA das Encomendas: ligada quando existe a chave (e ninguém desligou). Sem IA o sistema segue com o leitor por regras. */
export const iaEncomendasDisponivel = () => !!process.env.ANTHROPIC_API_KEY && process.env.ENCOMENDAS_IA_ATIVA !== "false";
