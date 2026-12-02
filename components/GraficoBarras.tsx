"use client";

import { formatBRL } from "@/lib/money";

/** Gráfico de barras simples (sem biblioteca): rótulo, barra proporcional e valor em reais. */
export function GraficoBarras({ titulo, barras }: { titulo: string; barras: { rotulo: string; centavos: number }[] }) {
  const max = Math.max(1, ...barras.map((b) => Math.abs(b.centavos)));
  return (
    <div className="space-y-1">
      <p className="text-xs font-semibold text-carvao-500">{titulo}</p>
      {barras.length === 0 && <p className="text-xs text-carvao-500">Sem dados no período.</p>}
      {barras.map((b) => (
        <div key={b.rotulo} className="flex items-center gap-2 text-xs">
          <span className="w-24 shrink-0 truncate text-carvao-700" title={b.rotulo}>{b.rotulo}</span>
          <div className="h-3 flex-1 rounded bg-crosta-100">
            <div className={`h-3 rounded ${b.centavos < 0 ? "bg-red-700" : "bg-vinho-500"}`} style={{ width: `${Math.max(2, (Math.abs(b.centavos) / max) * 100)}%` }} />
          </div>
          <span className="w-20 shrink-0 text-right font-semibold text-carvao-900">{formatBRL(b.centavos)}</span>
        </div>
      ))}
    </div>
  );
}
