"use client";

import { useState } from "react";
import { PhotoCapture } from "@/components/PhotoCapture";
import { avisar } from "@/lib/dialogo";
import { formatBRL, parseBRL } from "@/lib/money";

/**
 * Só a Administração: anexa (ou troca) o extrato da maquininha de um fechamento já feito.
 * Serve pro motoboy que foi pra casa depois da última entrega e mandou a foto do extrato pelo WhatsApp (pode vir da galeria).
 */
export function AnexarExtrato({ closingId, nome, cartaoCents, temExtrato, onDone }: { closingId: string; nome: string; cartaoCents: number; temExtrato: boolean; onDone: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState(cartaoCents > 0 ? (cartaoCents / 100).toFixed(2).replace(".", ",") : "");
  const [foto, setFoto] = useState<string | null>(null);
  const [fotoKey, setFotoKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function salvar() {
    if (busy || !foto) return;
    setBusy(true); setErro(null);
    const res = await fetch(`/api/delivery/fechamento/${closingId}/extrato`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cardTotal: valor, evidenceId: foto }) });
    setBusy(false);
    if (!res.ok) return setErro((await res.json().catch(() => null))?.message ?? "Não foi possível anexar.");
    setAberto(false); setFoto(null); setFotoKey((k) => k + 1);
    void avisar(`Extrato de ${nome} anexado.`);
    onDone();
  }

  if (!aberto) {
    return <button type="button" onClick={() => setAberto(true)} className="text-xs font-semibold text-vinho-500 hover:underline">{temExtrato ? "Trocar extrato da maquininha" : "Anexar extrato da maquininha"}</button>;
  }
  const v = parseBRL(valor);
  return (
    <div className="space-y-2 rounded-card bg-crosta-50 p-2">
      <p className="text-xs font-semibold text-carvao-900">Extrato da maquininha de {nome}{temExtrato ? " (troca o anterior, que continua guardado no histórico)" : ""}</p>
      <div>
        <label className="field-label">Total passado no cartão (R$)</label>
        <input className="field-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" />
      </div>
      <PhotoCapture key={fotoKey} kind="EXTRATO_MAQUININHA" label="Foto do extrato (pode ser da galeria)" onChange={setFoto} permitirGaleria />
      {erro && <p className="text-xs text-vinho-500">{erro}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={salvar} disabled={busy || !foto || v === null || v <= 0} className="btn-primary flex-1 text-sm">{busy ? "Salvando…" : `Anexar${v ? ` (${formatBRL(v)})` : ""}`}</button>
        <button type="button" onClick={() => setAberto(false)} className="btn-secondary flex-1 text-sm">Cancelar</button>
      </div>
    </div>
  );
}
