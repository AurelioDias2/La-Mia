"use client";

import { useState } from "react";

/**
 * Relatório em MENSAGEM (copiar / WhatsApp), PDF ou EXCEL — a pessoa escolhe.
 * `params` vai direto pra /api/delivery/exportar (ex: { relatorio: "motoboy", motoboyId, de, ate }).
 */
export function ExportarBotoes({ params, rotulo = "Enviar / baixar este relatório" }: { params: Record<string, string>; rotulo?: string }) {
  const [texto, setTexto] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const qs = (formato: string) => new URLSearchParams({ ...params, formato }).toString();

  async function gerarMensagem() {
    setCarregando(true); setMsg(null);
    const res = await fetch(`/api/delivery/exportar?${qs("texto")}`);
    setCarregando(false);
    const d = await res.json().catch(() => null);
    if (!res.ok) { setMsg(d?.message ?? "Não foi possível gerar a mensagem."); return; }
    setTexto(d.texto);
  }

  async function copiar() {
    if (!texto) return;
    try { await navigator.clipboard.writeText(texto); setMsg("Mensagem copiada! É só colar no WhatsApp."); }
    catch { setMsg("Não consegui copiar sozinho: toque na mensagem, selecione tudo e copie."); }
  }

  function whatsapp() {
    if (!texto) return;
    if (texto.length > 3500) { setMsg("A mensagem é grande demais pra abrir direto no WhatsApp. Use “Copiar” e cole na conversa."); return; }
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
  }

  return (
    <div className="card space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">{rotulo}</p>
      <div className="grid grid-cols-3 gap-2">
        <button type="button" onClick={gerarMensagem} disabled={carregando} className="btn-secondary text-sm">{carregando ? "Gerando…" : "Mensagem"}</button>
        <a href={`/api/delivery/exportar?${qs("pdf")}`} className="btn-secondary text-center text-sm">PDF</a>
        <a href={`/api/delivery/exportar?${qs("xlsx")}`} className="btn-secondary text-center text-sm">Excel</a>
      </div>
      {texto !== null && (
        <div className="space-y-2">
          <textarea readOnly value={texto} rows={10} className="field-input font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={copiar} className="btn-primary text-sm">Copiar mensagem</button>
            <button type="button" onClick={whatsapp} className="btn-secondary text-sm">Abrir no WhatsApp</button>
          </div>
        </div>
      )}
      {msg && <p className="text-xs text-carvao-700">{msg}</p>}
    </div>
  );
}
