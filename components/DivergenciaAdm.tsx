"use client";

import { useState } from "react";
import { formatBRL } from "@/lib/money";
import { avisar, pedirTexto } from "@/lib/dialogo";

async function chamar(url: string, metodo: "POST" | "DELETE", corpo: object) {
  const res = await fetch(url, { method: metodo, headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
  const d = await res.json().catch(() => null);
  return res.ok ? null : ((d?.message as string | undefined) ?? "Não foi possível salvar.");
}

/**
 * Só a Administração: decide a divergência de um motoboy (o que ele disse × o que o sistema calculou).
 * Aprovar = vale o valor do motoboy · Manter = vale o do sistema · Outro valor = a Administração define quanto o motoboy fez.
 */
export function DecidirDivergencia({ closingId, nome, calculadoCents, informadoCents, justificativa, onDone }: { closingId: string; nome: string; calculadoCents: number; informadoCents: number; justificativa?: string | null; onDone: () => void }) {
  const [outro, setOutro] = useState(false);
  const [total, setTotal] = useState("");
  const [nota, setNota] = useState("");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function decidir(decisao: "APROVAR" | "MANTER" | "AJUSTAR", extra: { total?: string; nota?: string } = {}) {
    setBusy(true); setErro(null);
    const msg = await chamar("/api/delivery/divergencias", "POST", { closingId, decisao, ...extra });
    setBusy(false);
    if (msg) return setErro(msg);
    onDone();
  }
  async function comNota(decisao: "APROVAR" | "MANTER") {
    const n = await pedirTexto(decisao === "APROVAR" ? `Aprovar o valor de ${formatBRL(informadoCents)} que ${nome} informou?\n\nObservação (opcional):` : `Manter o valor de ${formatBRL(calculadoCents)} que o sistema calculou para ${nome}?\n\nObservação (opcional):`, { opcional: true, botao: decisao === "APROVAR" ? "Aprovar" : "Manter" });
    if (n === null) return;
    void decidir(decisao, { nota: n });
  }

  return (
    <div className="space-y-2 rounded-card border border-vinho-500/40 bg-vinho-50 p-2 text-xs">
      <p className="font-semibold text-vinho-500">Divergência esperando a Administração</p>
      <p className="text-carvao-700">{nome} diz ter {formatBRL(informadoCents)}; o sistema calculou {formatBRL(calculadoCents)} (diferença de {formatBRL(informadoCents - calculadoCents)}).</p>
      {justificativa && <p className="text-carvao-700">Justificativa da equipe: “{justificativa}”</p>}
      {!outro ? (
        <div className="grid gap-2">
          <button type="button" disabled={busy} onClick={() => comNota("APROVAR")} className="btn-primary text-xs">Aprovar o valor do motoboy ({formatBRL(informadoCents)})</button>
          <button type="button" disabled={busy} onClick={() => comNota("MANTER")} className="btn-secondary text-xs">Manter o valor do sistema ({formatBRL(calculadoCents)})</button>
          <button type="button" disabled={busy} onClick={() => { setOutro(true); setTotal((informadoCents / 100).toFixed(2).replace(".", ",")); }} className="text-left font-semibold text-vinho-500 hover:underline">Definir outro valor…</button>
        </div>
      ) : (
        <div className="space-y-2">
          <div><label className="field-label">Quanto o motoboy fez no dia (R$)</label><input className="field-input" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} /></div>
          <div><label className="field-label">Motivo</label><input className="field-input" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ex: conferi a foto e o motoboy fez 3 entregas a mais" /></div>
          <div className="flex gap-2">
            <button type="button" disabled={busy || nota.trim().length < 3 || !total.trim()} onClick={() => decidir("AJUSTAR", { total, nota })} className="btn-primary flex-1 text-xs">{busy ? "Salvando…" : "Salvar valor"}</button>
            <button type="button" onClick={() => setOutro(false)} className="btn-secondary flex-1 text-xs">Voltar</button>
          </div>
        </div>
      )}
      {erro && <p className="text-vinho-500">{erro}</p>}
    </div>
  );
}

/** Só a Administração: muda o total do motoboy naquele dia direto da tela de fechamento (mesma regra do relatório). */
export function MudarTotalDoDia({ data, motoboyId, nome, totalAtualCents, ajustado, onDone }: { data: string; motoboyId: string; nome: string; totalAtualCents: number; ajustado: boolean; onDone: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [total, setTotal] = useState("");
  const [motivo, setMotivo] = useState("");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function salvar() {
    setBusy(true); setErro(null);
    const msg = await chamar("/api/delivery/ajuste-total", "POST", { motoboyId, data, total, motivo });
    setBusy(false);
    if (msg) return setErro(msg);
    setAberto(false); setMotivo(""); onDone();
  }
  async function voltar() {
    const m = await pedirTexto(`Voltar o total de ${nome} para o valor que o sistema calculou?\n\nMotivo (opcional):`, { opcional: true, botao: "Voltar ao calculado" });
    if (m === null) return;
    const msg = await chamar("/api/delivery/ajuste-total", "DELETE", { motoboyId, data, motivo: m || "Voltou ao valor calculado" });
    if (msg) void avisar(msg); else onDone();
  }

  if (!aberto) {
    return (
      <div className="flex flex-wrap gap-3 text-xs font-semibold">
        <button type="button" onClick={() => { setAberto(true); setTotal((totalAtualCents / 100).toFixed(2).replace(".", ",")); }} className="text-vinho-500 hover:underline">Mudar o total do dia</button>
        {ajustado && <button type="button" onClick={voltar} className="text-carvao-700 hover:underline">Voltar ao valor calculado</button>}
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-card bg-crosta-50 p-2 text-xs">
      <p className="text-carvao-500">Só a Administração muda o total do dia. O que o sistema calculou continua guardado e aparece no relatório.</p>
      <div><label className="field-label">Novo total do dia (R$)</label><input className="field-input" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} /></div>
      <div><label className="field-label">Motivo</label><input className="field-input" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex: motoboy mostrou a foto com o valor certo" /></div>
      {erro && <p className="text-vinho-500">{erro}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={busy || motivo.trim().length < 3 || !total.trim()} onClick={salvar} className="btn-primary flex-1 text-xs">{busy ? "Salvando…" : "Salvar total"}</button>
        <button type="button" onClick={() => setAberto(false)} className="btn-secondary flex-1 text-xs">Cancelar</button>
      </div>
    </div>
  );
}
