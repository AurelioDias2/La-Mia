"use client";

import { api } from "@/components/estoque/util";
import { useNivel } from "@/components/estoque/NivelContext";
import { avisar, confirmarAcao, pedirTexto } from "@/lib/dialogo";

export type TipoExclusao = "EXCLUIR_ITEM" | "EXCLUIR_LOCAL" | "EXCLUIR_FORNECEDOR" | "EXCLUIR_RECEITA" | "EXCLUIR_PEDIDO" | "EXCLUIR_COTACAO" | "EXCLUIR_NOTA" | "EXCLUIR_INVENTARIO" | "EXCLUIR_TRANSFERENCIA" | "EXCLUIR_PRODUCAO" | "EXCLUIR_PERDA";

/**
 * Botão único para “excluir”: a Administração exclui na hora (com motivo, que fica registrado);
 * qualquer outra pessoa envia um PEDIDO com motivo, que a Administração aprova ou recusa em Solicitações.
 * O servidor confere tudo de novo — a tela só muda o texto do botão.
 */
export function BotaoExcluir({ tipo, id, nome, aoConcluir, className = "text-xs font-semibold text-red-700 underline" }: { tipo: TipoExclusao; id: string; nome: string; aoConcluir?: () => void; className?: string }) {
  const { admin } = useNivel();
  type Previa = { nome: string; unidade: string; saldo: string; historico: string; emReceitas: string[] };
  /** Produto, só para a Administração: mostra o que existe ligado e pergunta (duas vezes, se preciso) antes de apagar. */
  async function perguntarProduto(): Promise<{ modo: "APAGAR_TUDO" | "DESATIVAR" } | null> {
    const pv = await api<Previa>(`solicitacoes/previa?itemId=${id}`);
    if (!pv.ok) { void avisar(pv.message ?? "", "Não foi possível"); return null; }
    const d = pv.data;
    if (d.emReceitas.length) { void avisar(`“${nome}” é usado nas receitas: ${d.emReceitas.join(", ")}. Tire o produto das receitas (Produção > Receitas > Editar) e tente de novo.`, "Não dá para excluir ainda"); return null; }
    const tem = Number(d.saldo) !== 0 || !!d.historico;
    const resumo = [Number(d.saldo) !== 0 ? `${Number(d.saldo).toLocaleString("pt-BR", { maximumFractionDigits: 4 })} ${d.unidade.toLowerCase()} em estoque` : "", d.historico].filter(Boolean).join(" e ");
    if (!tem) return (await confirmarAcao(`Excluir “${nome}”? Ele nunca foi usado, então será apagado de vez.`, { titulo: "Excluir produto", botao: "Excluir", perigo: true })) ? { modo: "APAGAR_TUDO" } : null;
    if (await confirmarAcao(`“${nome}” tem ${resumo}.\n\nExcluir DE VEZ apaga o produto e TODO o histórico dele (isso muda os relatórios e não dá para desfazer). Quer excluir de vez?`, { titulo: "Excluir de vez?", botao: "Sim, excluir de vez", perigo: true })) return { modo: "APAGAR_TUDO" };
    if (await confirmarAcao(`Então prefere só DESATIVAR “${nome}”? Ele some das listas e das buscas, mas o histórico e o saldo ficam guardados. Dá para reativar quando quiser.`, { titulo: "Só desativar?", botao: "Sim, só desativar" })) return { modo: "DESATIVAR" };
    return null;
  }
  async function clicar() {
    let modo: "APAGAR_TUDO" | "DESATIVAR" | undefined;
    if (admin && tipo === "EXCLUIR_ITEM") { const r = await perguntarProduto(); if (!r) return; modo = r.modo; }
    const motivo = await pedirTexto(
      admin ? `${modo === "DESATIVAR" ? "Desativar" : "Excluir"} “${nome}”: escreva o motivo (fica registrado).` : `Por que você quer excluir “${nome}”? A Administração vai analisar o seu pedido.`,
      { titulo: admin ? (modo === "DESATIVAR" ? "Desativar" : "Excluir") : "Pedir exclusão", botao: admin ? (modo === "DESATIVAR" ? "Desativar" : "Excluir") : "Enviar pedido", perigo: admin },
    );
    if (!motivo) return;
    const r = await api<{ executado: boolean; resultado: string | null; numero: number }>("solicitacoes", { corpo: { kind: tipo, targetId: id, reason: motivo, ...(modo ? { payload: { modo } } : {}) } });
    if (!r.ok) { void avisar(r.message ?? "", "Não foi possível"); return; }
    void avisar(r.data.executado ? (r.data.resultado ?? "Feito.") : `Pedido #${r.data.numero} enviado. A Administração vai aprovar ou recusar — você recebe o aviso aqui no sistema.`, r.data.executado ? "Pronto" : "Pedido enviado");
    aoConcluir?.();
  }
  return <button type="button" className={className} onClick={() => void clicar()}>{admin ? "Excluir" : "Pedir exclusão"}</button>;
}
