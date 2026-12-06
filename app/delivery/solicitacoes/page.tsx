"use client";

import { pedirTexto, confirmarAcao, avisar } from "@/lib/dialogo";
import { useEffect, useState } from "react";
import { formatBRL } from "@/lib/money";

type Sol = {
  id: string; rotulo: string; summary: string; message: string; status: "PENDENTE" | "APROVADA" | "RECUSADA";
  solicitante: string; kind: string; currentCents: number | null; requestedCents: number | null; requestedCount: number | null; evidenceId: string | null; createdAt: string; resolvedAt: string | null; resolutionNote: string | null; resolvidoPor: string | null;
};

const quando = (d: string) => new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function SolicitacoesPage() {
  const [lista, setLista] = useState<Sol[] | undefined>(undefined);
  const [nivel, setNivel] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/delivery/solicitacoes");
    setLista(res.ok ? await res.json() : []);
  }
  useEffect(() => {
    load();
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level));
  }, []);

  async function decidir(s: Sol, decisao: "APROVAR" | "RECUSAR") {
    let note = "";
    let value: string | undefined;
    if (decisao === "APROVAR" && s.kind === "ADICIONAL_MOTOBOY") {
      const v = await pedirTexto(`${s.summary}\n\nQuanto liberar de adicional (R$)? Pode mudar o valor pedido — pra mais ou pra menos.`, { valorInicial: ((s.requestedCents ?? 0) / 100).toFixed(2).replace(".", ","), botao: "Liberar" });
      if (!v?.trim()) return;
      value = v;
    } else if (decisao === "RECUSAR") {
      note = await pedirTexto("Por que está recusando? (a pessoa vai ver)") ?? "";
      if (!note.trim()) return;
    } else if (!await confirmarAcao(`Aprovar e executar agora?\n\n${s.rotulo}\n${s.summary}${s.kind === "CORRIGIR_SITE" ? `\n\nO valor do site do motoboy muda de ${s.currentCents != null ? formatBRL(s.currentCents) : "—"} para ${formatBRL(s.requestedCents ?? 0)}${s.requestedCount != null ? ` (${s.requestedCount} entregas)` : ""} e o total dele no dia é refeito. O valor antigo fica no histórico.` : s.kind === "ADICIONAL_MOTOBOY" ? `\n\nO adicional de ${formatBRL(s.requestedCents ?? 0)} passa a contar no pagamento desse motoboy.` : s.kind === "TROCAR_MOTOBOY" ? "\n\nA entrega passa para o motoboy pedido. O valor e a foto continuam os mesmos e o fechamento dos dois motoboys é refeito." : s.kind === "ALTERAR_TAXA" ? `\n\nO valor muda de ${s.currentCents != null ? formatBRL(s.currentCents) : "sem valor"} para ${formatBRL(s.requestedCents ?? 0)}. O valor antigo fica no histórico.` : "\n\nO lançamento continua guardado, marcado como cancelado/estornado."}`)) return;
    const res = await fetch(`/api/delivery/solicitacoes/${s.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decisao, note, value }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível concluir.");
    load();
  }

  async function enviarLivre(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setEnviando(true); setErro(null);
    const res = await fetch("/api/delivery/solicitacoes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "OUTRO", message: msg }) });
    setEnviando(false);
    if (!res.ok) return setErro((await res.json().catch(() => null))?.message ?? "Não foi possível enviar.");
    setMsg("");
    load();
  }

  if (lista === undefined) return <p className="text-carvao-500">Carregando…</p>;
  const admin = nivel === "ADMIN";
  const pendentes = lista.filter((s) => s.status === "PENDENTE");
  const resolvidas = lista.filter((s) => s.status !== "PENDENTE");

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-vinho-500">Solicitações de correção</h1>
        <p className="text-sm text-carvao-500">
          {admin ? "Pedidos da equipe para cancelar ou estornar lançamentos. Ao aprovar, o sistema faz a correção (nada é apagado: fica marcado com o motivo)."
            : "Colocou algo errado? Use “Pedir correção” no lançamento. Só a Administração cancela ou estorna — aqui você acompanha a resposta."}
        </p>
      </div>

      {!admin && (
        <form onSubmit={enviarLivre} className="card space-y-2">
          <label className="field-label">Outro pedido para a Administração</label>
          <textarea className="field-input" rows={2} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Ex: lancei o valor do caixa errado hoje cedo…" />
          {erro && <p className="text-sm text-vinho-500">{erro}</p>}
          <button type="submit" disabled={enviando || msg.trim().length < 5} className="btn-primary w-full text-sm">{enviando ? "Enviando…" : "Enviar pedido"}</button>
        </form>
      )}

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Aguardando resposta ({pendentes.length})</p>
        {pendentes.length === 0 && <p className="text-sm text-carvao-500">Nenhum pedido pendente.</p>}
        {pendentes.map((s) => (
          <div key={s.id} className="card space-y-1">
            <p className="text-sm font-semibold text-carvao-900">{s.rotulo}</p>
            <p className="text-xs text-carvao-700">{s.summary}</p>
            {(s.kind === "ALTERAR_TAXA" || s.kind === "CORRIGIR_SITE") && (
              <div className="grid grid-cols-2 gap-2 text-center text-sm">
                <div className="rounded-card bg-crosta-50 p-2"><p className="text-[11px] text-carvao-500">{s.kind === "CORRIGIR_SITE" ? "Site digitado no fechamento" : "Valor lançado"}</p><p className="font-semibold text-carvao-900">{s.currentCents != null ? formatBRL(s.currentCents) : "—"}</p></div>
                <div className="rounded-card bg-oliva-500/10 p-2"><p className="text-[11px] text-carvao-500">{s.kind === "CORRIGIR_SITE" ? "Valor correto para o motoboy" : "O motoboy diz que é"}</p><p className="font-semibold text-oliva-500">{formatBRL(s.requestedCents ?? 0)}{s.kind === "CORRIGIR_SITE" && s.requestedCount != null && ` · ${s.requestedCount} entregas`}</p></div>
              </div>
            )}
            {s.kind === "ADICIONAL_MOTOBOY" && (
              <div className="rounded-card bg-oliva-500/10 p-2 text-center text-sm"><p className="text-[11px] text-carvao-500">Adicional pedido</p><p className="font-semibold text-oliva-500">{formatBRL(s.requestedCents ?? 0)}</p></div>
            )}
            {s.evidenceId && <a href={`/api/delivery/evidence/${s.evidenceId}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-carvao-700 underline">{s.kind === "CORRIGIR_SITE" ? "Ver a foto do relatório do site" : s.kind === "ADICIONAL_MOTOBOY" ? "Ver a foto / comprovante" : "Ver a foto da entrega"}</a>}
            <p className="rounded-card bg-crosta-50 p-2 text-sm text-carvao-900">“{s.message}”</p>
            <p className="text-xs text-carvao-500">{s.solicitante} · {quando(s.createdAt)}</p>
            {admin && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button onClick={() => decidir(s, "APROVAR")} className="btn-primary text-sm">{s.rotulo === "Outro pedido" ? "Marcar como resolvido" : s.kind === "CORRIGIR_SITE" ? "Aprovar e corrigir o valor" : s.kind === "TROCAR_MOTOBOY" ? "Aprovar e trocar o motoboy" : s.kind === "ALTERAR_TAXA" ? "Aprovar e mudar o valor" : s.kind === "ADICIONAL_MOTOBOY" ? "Liberar adicional" : "Aprovar e executar"}</button>
                <button onClick={() => decidir(s, "RECUSAR")} className="btn-secondary text-sm">Recusar</button>
              </div>
            )}
          </div>
        ))}
      </div>

      {resolvidas.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Respondidas</p>
          {resolvidas.map((s) => (
            <div key={s.id} className="card space-y-0.5 opacity-80">
              <p className="text-sm font-semibold text-carvao-900">{s.rotulo} — <span className={s.status === "APROVADA" ? "text-oliva-500" : "text-vinho-500"}>{s.status === "APROVADA" ? "aprovada" : "recusada"}</span></p>
              <p className="text-xs text-carvao-700">{s.summary}</p>
              <p className="text-xs text-carvao-500">“{s.message}” · {s.solicitante} · {quando(s.createdAt)}</p>
              <p className="text-xs text-carvao-500">{s.status === "APROVADA" ? "Aprovada" : "Recusada"} por {s.resolvidoPor ?? "—"}{s.resolvedAt ? ` em ${quando(s.resolvedAt)}` : ""}{s.resolutionNote ? ` — ${s.resolutionNote}` : ""}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
