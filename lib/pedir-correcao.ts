import { pedirTexto, avisar } from "@/lib/dialogo";
// Só no navegador. Quem só registra não cancela/estorna: pede à Administração.
export type TipoPedido = "CANCELAR_PEDIDO" | "TROCAR_MOTOBOY" | "ALTERAR_TAXA" | "CORRIGIR_SITE" | "ESTORNAR_MOVIMENTO" | "CANCELAR_REENVIO" | "CANCELAR_RETORNO" | "CANCELAR_TAXA_EXTRA" | "CANCELAR_RECLAMACAO" | "ADICIONAL_MOTOBOY" | "OUTRO";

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

/** Equipe pede pra Administração passar a entrega pro motoboy certo (foi lançada no errado). A equipe escolhe qual motoboy. */
export async function pedirTrocaMotoboy(orderId: string, descricao: string, motoboyAtualId: string, motoboys: { id: string; nome: string }[]): Promise<boolean> {
  const outros = motoboys.filter((m) => m.id !== motoboyAtualId);
  if (outros.length === 0) { void avisar("Não há outro motoboy cadastrado."); return false; }
  const resp = await pedirTexto(`${descricao}\n\nPra qual motoboy essa entrega deve ir? Digite o número:\n${outros.map((m, i) => `${i + 1} - ${m.nome}`).join("\n")}`);
  if (!resp) return false;
  const novo = outros[Number.parseInt(resp, 10) - 1];
  if (!novo) { void avisar("Número inválido."); return false; }
  const mensagem = await pedirTexto(`Pedir à Administração para passar essa entrega para ${novo.nome}. Explique (opcional):`, { opcional: true, botao: "Enviar pedido" });
  if (mensagem === null) return false;
  const res = await fetch("/api/delivery/solicitacoes", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "TROCAR_MOTOBOY", targetId: orderId, message: mensagem, newMotoboyId: novo.id }),
  });
  if (!res.ok) {
    void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível enviar o pedido.");
    return false;
  }
  void avisar(`Pedido enviado para a Administração: passar para ${novo.nome}. Você acompanha em “Solicitações”.`);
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

const dinheiro = (c: number) => (c / 100).toFixed(2).replace(".", ",");

/**
 * A foto do relatório do site mostra um valor diferente do digitado: a equipe escreve o valor correto pro motoboy e explica;
 * a Administração vê a foto e aprova ou recusa. `sugeridoCents` = o que o sistema leu na foto.
 */
export async function pedirCorrecaoSite(p: { closingId: string; nome: string; digitadoCents: number; digitadoQtd: number; sugeridoCents: number | null; sugeridoQtd: number | null }): Promise<boolean> {
  const dica = p.sugeridoCents != null ? `
A foto mostra ${dinheiro(p.sugeridoCents)}${p.sugeridoQtd != null ? ` (${p.sugeridoQtd} entregas)` : ""}.` : "";
  const valor = await pedirTexto(`Site próprio de ${p.nome}: digitado ${dinheiro(p.digitadoCents)} (${p.digitadoQtd} entregas).${dica}

Qual é o valor CORRETO do site para o motoboy (R$)?`, { valorInicial: p.sugeridoCents != null ? dinheiro(p.sugeridoCents) : "" });
  if (!valor) return false;
  const qtdTxt = await pedirTexto(`Quantas entregas do site são? (a foto mostra ${p.sugeridoQtd ?? "?"}; hoje está ${p.digitadoQtd})`, { valorInicial: String(p.sugeridoQtd ?? p.digitadoQtd) });
  if (qtdTxt === null) return false;
  const qtd = Number.parseInt(qtdTxt, 10);
  const mensagem = await pedirTexto("Explique por que o valor digitado ficou diferente da foto. A Administração vai ver a foto e aprovar ou recusar:");
  if (!mensagem) return false;
  const res = await fetch("/api/delivery/solicitacoes", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "CORRIGIR_SITE", targetId: p.closingId, message: mensagem, requested: valor, requestedCount: Number.isFinite(qtd) ? qtd : null }),
  });
  if (!res.ok) {
    void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível enviar o pedido.");
    return false;
  }
  void avisar("Pedido enviado para a Administração. Você acompanha em “Solicitações”.");
  return true;
}
