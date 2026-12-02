import { pedirTexto, avisar } from "@/lib/dialogo";
// Só no navegador. Quem só registra não cancela/estorna: pede à Administração.
export type TipoPedido = "CANCELAR_PEDIDO" | "ALTERAR_TAXA" | "ESTORNAR_MOVIMENTO" | "CANCELAR_REENVIO" | "CANCELAR_RETORNO" | "CANCELAR_TAXA_EXTRA" | "CANCELAR_RECLAMACAO" | "OUTRO";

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

/** Equipe pede pra Administração mudar o valor de uma entrega (ex: o motoboy diz que o valor certo é outro). A foto da entrega já está anexada. */
export async function pedirAlteracaoTaxa(orderId: string, descricao: string, atualCents: number | null): Promise<boolean> {
  const novo = await pedirTexto(`${descricao}\nValor lançado: ${atualCents != null ? (atualCents / 100).toFixed(2).replace(".", ",") : "sem valor"}.\n\nQual valor o motoboy diz que é o certo (R$)?`);
  if (!novo) return false;
  const mensagem = await pedirTexto("Explique (ex: o motoboy falou que a taxa desse bairro é esse valor). A Administração vai ver a foto e responder:");
  if (!mensagem) return false;
  const res = await fetch("/api/delivery/solicitacoes", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "ALTERAR_TAXA", targetId: orderId, message: mensagem, requested: novo }),
  });
  if (!res.ok) {
    void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível enviar o pedido.");
    return false;
  }
  void avisar("Pedido enviado para a Administração. Você acompanha em “Solicitações”.");
  return true;
}
