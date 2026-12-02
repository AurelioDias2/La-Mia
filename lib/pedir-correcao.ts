import { pedirTexto, avisar } from "@/lib/dialogo";
// Só no navegador. Quem só registra não cancela/estorna: pede à Administração.
export type TipoPedido = "CANCELAR_PEDIDO" | "ESTORNAR_MOVIMENTO" | "CANCELAR_REENVIO" | "CANCELAR_RETORNO" | "CANCELAR_TAXA_EXTRA" | "CANCELAR_RECLAMACAO" | "OUTRO";

export async function pedirCorrecao(kind: TipoPedido, targetId: string | null, texto: string, summary?: string): Promise<boolean> {
  const mensagem = await pedirTexto(`${texto}\n\nExplique o que está errado — a Administração vai ver e responder:`);
  if (!mensagem) return false;
  const res = await fetch("/api/delivery/solicitacoes", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, targetId, message: mensagem, summary }),
  });
  if (!res.ok) {
    void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível enviar o pedido.");
    return false;
  }
  void avisar("Pedido enviado para a Administração. Você acompanha em “Solicitações”.");
  return true;
}
