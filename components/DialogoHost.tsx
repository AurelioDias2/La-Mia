"use client";

import { useEffect, useState } from "react";
import { registrarHost, type PedidoDialogo } from "@/lib/dialogo";

/** Mostra as janelinhas pedidas por lib/dialogo.ts. Fica montado uma vez só, no layout do Delivery. */
export function DialogoHost() {
  const [fila, setFila] = useState<PedidoDialogo[]>([]);
  const [valor, setValor] = useState("");
  const atual = fila[0] ?? null;

  useEffect(() => {
    registrarHost((p) => setFila((f) => [...f, p]));
    return () => registrarHost(null);
  }, []);
  useEffect(() => { setValor(atual && atual.tipo === "texto" ? atual.valorInicial ?? "" : ""); }, [atual]);

  if (!atual) return null;
  const fechar = () => setFila((f) => f.slice(1));
  const cancelar = () => { if (atual.tipo === "texto") atual.resolver(null); else if (atual.tipo === "confirmar") atual.resolver(false); else atual.resolver(); fechar(); };
  const ok = () => {
    if (atual.tipo === "texto") { if (!atual.opcional && !valor.trim()) return; atual.resolver(valor); }
    else if (atual.tipo === "confirmar") atual.resolver(true);
    else atual.resolver();
    fechar();
  };
  const perigo = atual.tipo !== "aviso" && atual.perigo;
  const botao = atual.tipo === "aviso" ? "OK" : atual.botao ?? (atual.tipo === "texto" ? "Confirmar" : "Sim");

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" role="dialog" aria-modal="true" onClick={atual.tipo === "aviso" ? undefined : cancelar}>
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-card bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
        {atual.titulo && <p className="mb-1 font-display text-lg font-semibold text-vinho-500">{atual.titulo}</p>}
        <p className="whitespace-pre-line text-sm text-carvao-900">{atual.texto}</p>
        {atual.tipo === "texto" && (
          <textarea
            autoFocus rows={atual.opcional ? 2 : 3} className="field-input mt-3" value={valor} onChange={(e) => setValor(e.target.value)}
            placeholder={atual.opcional ? "Opcional" : "Escreva aqui"}
          />
        )}
        <div className={`mt-4 grid gap-2 ${atual.tipo === "aviso" ? "" : "grid-cols-2"}`}>
          {atual.tipo !== "aviso" && <button type="button" onClick={cancelar} className="btn-secondary text-sm">Cancelar</button>}
          <button
            type="button" onClick={ok} disabled={atual.tipo === "texto" && !atual.opcional && !valor.trim()}
            className={`text-sm disabled:opacity-50 ${perigo ? "rounded-card bg-vinho-500 px-4 py-2 font-semibold text-white" : "btn-primary"}`}
          >{botao}</button>
        </div>
      </div>
    </div>
  );
}
