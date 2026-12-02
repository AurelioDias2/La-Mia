"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PhotoCapture } from "@/components/PhotoCapture";
import { HUMOR_CLIENTE, RESOLUCAO_RECLAMACAO, TIPOS_RECLAMACAO } from "@/lib/delivery-labels";
import { avisar, pedirTexto } from "@/lib/dialogo";
import { pedirCorrecao } from "@/lib/pedir-correcao";

type Rec = {
  id: string; hora: string; tipo: string; descricao: string; cliente: string | null; pedido: string | null; evidenceId: string;
  resolucao: "SOLUCIONADO" | "NAO_SOLUCIONADO" | null; humor: "TRANQUILO" | "CHATEADO" | null; observacao: string | null; respondida: boolean;
  status: "ATIVO" | "CANCELADO"; cancelReason: string | null;
};
type Dados = { shiftId: string; status: "ABERTO" | "PENDENTE" | "FECHADO"; reclamacoes: Rec[] } | null;

const hora = (d: string) => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

export default function ReclamacoesPage() {
  const [dados, setDados] = useState<Dados | undefined>(undefined);
  const [nivel, setNivel] = useState<string | null>(null);
  const [form, setForm] = useState({ type: "", customerName: "", orderNumber: "", description: "" });
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [fotoKey, setFotoKey] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [respondendo, setRespondendo] = useState<string | null>(null);
  const [r, setR] = useState<{ resolution: string; customerMood: string; note: string }>({ resolution: "", customerMood: "", note: "" });

  async function load() {
    setDados(await fetch("/api/delivery/reclamacoes").then((x) => x.json()));
  }
  useEffect(() => { load(); fetch("/api/delivery/me").then((x) => x.json()).then((d) => setNivel(d.level)); }, []);

  async function registrar(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErro(null);
    const res = await fetch("/api/delivery/reclamacoes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, evidenceId: fotoId }) });
    setBusy(false);
    if (!res.ok) return setErro((await res.json().catch(() => null))?.message ?? "Não foi possível registrar.");
    setForm({ type: "", customerName: "", orderNumber: "", description: "" }); setFotoId(null); setFotoKey((k) => k + 1);
    load();
  }

  function abrirResposta(c: Rec) {
    setRespondendo(c.id);
    setR({ resolution: c.resolucao ?? "", customerMood: c.humor ?? "", note: c.observacao ?? "" });
  }
  async function responder() {
    if (!respondendo) return;
    const res = await fetch(`/api/delivery/reclamacoes/${respondendo}/responder`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(r) });
    if (!res.ok) { await avisar((await res.json().catch(() => null))?.message ?? "Não foi possível salvar a resposta.", "Não deu certo"); return; }
    setRespondendo(null);
    load();
  }
  async function cancelar(c: Rec) {
    const motivo = await pedirTexto("A reclamação continua guardada, marcada como cancelada.", { titulo: "Cancelar reclamação", botao: "Cancelar reclamação" });
    if (!motivo) return;
    const res = await fetch(`/api/delivery/reclamacoes/${c.id}/cancelar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: motivo }) });
    if (!res.ok) await avisar((await res.json().catch(() => null))?.message ?? "Não foi possível cancelar.");
    load();
  }

  if (dados === undefined) return <p className="text-carvao-500">Carregando…</p>;
  if (dados === null) {
    return (
      <div className="card">
        <p className="font-semibold text-carvao-900">Não há expediente aberto hoje.</p>
        <Link href="/delivery/expediente/abrir" className="btn-primary mt-3 block text-center">Abrir expediente</Link>
      </div>
    );
  }

  const aberto = dados.status === "ABERTO";
  const ativas = dados.reclamacoes.filter((c) => c.status === "ATIVO");
  const semResposta = ativas.filter((c) => !c.respondida).length;
  const exigeNota = r.resolution === "NAO_SOLUCIONADO" || r.customerMood === "CHATEADO";
  const respostaPronta = !!r.resolution && !!r.customerMood && (!exigeNota || r.note.trim().length >= 5);
  const pronto = !!form.type && form.description.trim().length >= 5 && !!fotoId;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-vinho-500">Reclamações do dia</h1>
        <p className="text-sm text-carvao-500">Cliente reclamou (cookie errado, cabelo, atraso…)? Registre com o <b>print da conversa</b>. No fim do dia, responda: foi solucionado? o cliente ficou tranquilo? O print e a resposta saem no relatório do dia.</p>
      </div>

      {semResposta > 0 && <p className="rounded-card bg-crosta-50 p-2 text-sm font-semibold text-vinho-500">{semResposta} reclamação(ões) ainda sem resposta. Responda antes de encerrar o dia.</p>}

      {aberto && (
        <form onSubmit={registrar} className="card space-y-3">
          <p className="text-sm font-semibold text-carvao-900">Registrar reclamação</p>
          <select className="field-input" value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))} required>
            <option value="">Qual foi a reclamação?</option>
            {Object.entries(TIPOS_RECLAMACAO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input className="field-input" placeholder="Nome do cliente" value={form.customerName} onChange={(e) => setForm((f) => ({ ...f, customerName: e.target.value }))} />
            <input className="field-input" placeholder="Nº do pedido (se souber)" value={form.orderNumber} onChange={(e) => setForm((f) => ({ ...f, orderNumber: e.target.value }))} />
          </div>
          <div>
            <label className="field-label">O que o cliente disse</label>
            <textarea className="field-input" rows={3} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} required />
          </div>
          <PhotoCapture key={fotoKey} kind="RECLAMACAO" label="Print da conversa com o cliente (obrigatório)" onChange={setFotoId} />
          {erro && <p className="text-sm text-vinho-500">{erro}</p>}
          <button type="submit" disabled={busy || !pronto} className="btn-primary w-full">{busy ? "Salvando…" : "Registrar reclamação"}</button>
        </form>
      )}

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Reclamações de hoje ({ativas.length})</p>
        {dados.reclamacoes.length === 0 && <p className="text-sm text-carvao-500">Nenhuma reclamação hoje.</p>}
        {dados.reclamacoes.map((c) => (
          <div key={c.id} className={`card space-y-1 ${c.status === "CANCELADO" ? "opacity-50" : ""}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-carvao-900">{hora(c.hora)} · {c.cliente ?? "cliente"}{c.pedido && ` · pedido #${c.pedido}`}</p>
                <p className="text-xs text-carvao-500">{(TIPOS_RECLAMACAO as Record<string, string>)[c.tipo] ?? c.tipo}</p>
              </div>
              <a href={`/api/delivery/evidence/${c.evidenceId}`} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-semibold text-carvao-700 hover:underline">Ver print</a>
            </div>
            <p className="text-sm text-carvao-900">{c.descricao}</p>
            {c.status === "CANCELADO" && <p className="text-xs font-semibold text-vinho-500">Cancelada: {c.cancelReason}</p>}

            {c.status === "ATIVO" && c.respondida && respondendo !== c.id && (
              <p className={`rounded-card p-1.5 text-xs font-semibold ${c.resolucao === "SOLUCIONADO" && c.humor === "TRANQUILO" ? "bg-oliva-50 text-oliva-500" : "bg-crosta-50 text-vinho-500"}`}>
                {(RESOLUCAO_RECLAMACAO as Record<string, string>)[c.resolucao!]} · {(HUMOR_CLIENTE as Record<string, string>)[c.humor!]}{c.observacao ? ` — ${c.observacao}` : ""}
              </p>
            )}

            {c.status === "ATIVO" && aberto && respondendo !== c.id && (
              <div className="flex flex-wrap gap-3 text-xs font-semibold">
                <button onClick={() => abrirResposta(c)} className="text-vinho-500 hover:underline">{c.respondida ? "Alterar resposta" : "Responder (fim do dia)"}</button>
                {nivel === "ADMIN"
                  ? <button onClick={() => cancelar(c)} className="text-vinho-500 hover:underline">Cancelar</button>
                  : <button onClick={() => pedirCorrecao("CANCELAR_RECLAMACAO", c.id, "Pedir à Administração para cancelar essa reclamação.")} className="text-vinho-500 hover:underline">Pedir correção</button>}
              </div>
            )}

            {respondendo === c.id && (
              <div className="space-y-3 border-t border-carvao-100 pt-3">
                <div>
                  <p className="field-label">Foi solucionado?</p>
                  <div className="grid grid-cols-2 gap-2">
                    {(["SOLUCIONADO", "NAO_SOLUCIONADO"] as const).map((v) => (
                      <button key={v} type="button" onClick={() => setR((x) => ({ ...x, resolution: v }))} className={`rounded-card border px-3 py-2 text-sm font-semibold ${r.resolution === v ? "border-vinho-500 bg-vinho-500 text-white" : "border-carvao-100 bg-white text-carvao-700"}`}>{v === "SOLUCIONADO" ? "Sim, solucionado" : "Não solucionado"}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="field-label">Como o cliente ficou?</p>
                  <div className="grid grid-cols-2 gap-2">
                    {(["TRANQUILO", "CHATEADO"] as const).map((v) => (
                      <button key={v} type="button" onClick={() => setR((x) => ({ ...x, customerMood: v }))} className={`rounded-card border px-3 py-2 text-sm font-semibold ${r.customerMood === v ? "border-vinho-500 bg-vinho-500 text-white" : "border-carvao-100 bg-white text-carvao-700"}`}>{v === "TRANQUILO" ? "Ficou tranquilo" : "Ficou chateado"}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="field-label">{exigeNota ? "Explique o que aconteceu (obrigatório)" : "Observação (opcional)"}</label>
                  <textarea className="field-input" rows={2} value={r.note} onChange={(e) => setR((x) => ({ ...x, note: e.target.value }))} />
                </div>
                <div className="flex gap-2">
                  <button onClick={responder} disabled={!respostaPronta} className="btn-primary flex-1 disabled:opacity-50">Salvar resposta</button>
                  <button onClick={() => setRespondendo(null)} className="btn-secondary flex-1">Cancelar</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
