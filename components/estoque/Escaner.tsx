"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Lê código de barras pela câmera traseira (HTTPS). Sempre tem a saída manual: digitar o código.
 * No computador, o leitor USB funciona como teclado — a caixa de busca já recebe o código + Enter.
 */
export function Escaner({ onCodigo, onFechar }: { onCodigo: (codigo: string) => void; onFechar: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [lendo, setLendo] = useState(true);

  useEffect(() => {
    let parar: (() => void) | null = null;
    let vivo = true;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("sem-camera");
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const leitor = new BrowserMultiFormatReader(undefined, { delayBetweenScanAttempts: 150 });
        const ctl = await leitor.decodeFromConstraints({ video: { facingMode: { ideal: "environment" } } }, video.current!, (res) => {
          if (res && vivo) { vivo = false; navigator.vibrate?.(60); ctl.stop(); onCodigo(res.getText()); }
        });
        parar = () => ctl.stop();
        if (!vivo) ctl.stop();
      } catch (e) {
        setLendo(false);
        setErro(/Permission|NotAllowed/i.test(String(e)) ? "A câmera está bloqueada. Libere a câmera nas permissões do navegador ou digite o código abaixo." : "Não consegui abrir a câmera aqui (precisa de HTTPS e de uma câmera). Digite o código abaixo.");
      }
    })();
    return () => { vivo = false; parar?.(); };
  }, [onCodigo]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/90 p-4">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3">
        <p className="text-center text-sm font-semibold text-white">Aponte a câmera para o código de barras</p>
        <div className="relative flex-1 overflow-hidden rounded-2xl bg-black">
          <video ref={video} className="h-full w-full object-cover" muted playsInline />
          {lendo && <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/80" />}
        </div>
        {erro && <p className="rounded-xl bg-white p-3 text-sm text-vinho-700">{erro}</p>}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (manual.trim()) onCodigo(manual.trim()); }}>
          <input value={manual} onChange={(e) => setManual(e.target.value)} inputMode="numeric" placeholder="Ou digite o código" className="field-input flex-1" />
          <button className="btn-primary px-4" type="submit">OK</button>
        </form>
        <button type="button" onClick={onFechar} className="btn-secondary w-full bg-white">Fechar</button>
      </div>
    </div>
  );
}
