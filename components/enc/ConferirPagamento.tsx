"use client";

import { useState } from "react";
import { Alerta, Btn, R$, inputCls, postar } from "@/components/enc/ui";

export type PagamentoLinha = { id: string; state: string; amountCents: number; confirmedCents?: number | null; method: string; payerName?: string | null; transactionId?: string | null; scheduled?: boolean; attachmentId?: string | null; note?: string | null };

export const ROTULO_ESTADO: Record<string, string> = { RECEBIDO: "Recebido", ANALISADO: "Analisado", DIVERGENTE: "Divergente", AGUARDANDO_BANCO: "Aguardando banco", CONFIRMADO: "Confirmado", REJEITADO: "Rejeitado" };

/** Conferência do comprovante. Ler o comprovante NÃO confirma o pagamento: quem confirma o crédito é a Administração ou o responsável. */
export function ConferirPagamento({ p, nivel, onFeito }: { p: PagamentoLinha; nivel: string; onFeito: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [nota, setNota] = useState("");
  const [valor, setValor] = useState(String((p.amountCents / 100).toFixed(2)).replace(".", ","));
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const podeConfirmar = nivel === "ADMIN" || nivel === "RESPONSAVEL";
  if (p.state === "CONFIRMADO" || p.state === "REJEITADO") return null;

  async function decidir(decisao: string) {
    if (ocupado) return;
    setOcupado(true); setErro(null);
    const cents = Math.round(Number(valor.replace(/\./g, "").replace(",", ".")) * 100);
    const r = await postar(`/api/encomendas/comprovantes/${p.id}`, { acao: "conferir", decisao, nota: nota || null, valorCreditadoCents: decisao === "CONFIRMAR" && cents > 0 ? cents : null });
    setOcupado(false);
    if (!r.ok) return setErro(r.erro);
    setAberto(false); onFeito();
  }
  if (!aberto) return <Btn onClick={() => setAberto(true)}>Conferir</Btn>;
  return (
    <div className="mt-2 w-full space-y-2 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3">
      {p.scheduled && <Alerta tipo="aviso">Esse comprovante é de um Pix <b>agendado</b>: só confirme depois que o dinheiro cair na conta.</Alerta>}
      <p className="text-xs text-gray-600">Valor informado no comprovante: <b>{R$(p.amountCents)}</b>. Confirme só o que <b>realmente caiu</b> na conta.</p>
      {podeConfirmar && <label className="block text-xs font-semibold text-gray-600">Valor que caiu na conta (R$)<input className={inputCls} inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></label>}
      <label className="block text-xs font-semibold text-gray-600">Observação (obrigatória para rejeitar ou divergente)<input className={inputCls} value={nota} onChange={(e) => setNota(e.target.value)} /></label>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      <div className="flex flex-wrap gap-2">
        {podeConfirmar && <Btn variante="primario" disabled={ocupado} onClick={() => decidir("CONFIRMAR")}>Confirmar crédito no banco</Btn>}
        <Btn disabled={ocupado} onClick={() => decidir("AGUARDANDO_BANCO")}>Aguardando banco</Btn>
        <Btn disabled={ocupado} onClick={() => decidir("ANALISADO")}>Marcar como analisado</Btn>
        <Btn variante="perigo" disabled={ocupado} onClick={() => decidir("DIVERGENTE")}>Divergente</Btn>
        {podeConfirmar && <Btn variante="perigo" disabled={ocupado} onClick={() => decidir("REJEITAR")}>Rejeitar</Btn>}
        <Btn variante="fantasma" onClick={() => setAberto(false)}>Fechar</Btn>
      </div>
      {!podeConfirmar && <p className="text-xs text-gray-500">A confirmação do crédito é feita pela Administração ou pelo responsável.</p>}
    </div>
  );
}
