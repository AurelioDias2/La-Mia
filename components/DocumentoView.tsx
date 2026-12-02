"use client";

import { formatBRL } from "@/lib/money";
import type { Documento, Celula } from "@/lib/exportacao";
import { GraficoBarras } from "@/components/GraficoBarras";

const texto = (v: Celula): string => (v === null || v === undefined ? "" : typeof v === "object" ? formatBRL(v.c) : String(v));

/** Mostra na tela o mesmo relatório que vira mensagem / PDF / Excel. */
export function DocumentoView({ doc }: { doc: Documento }) {
  return (
    <div className="space-y-4">
      {doc.secoes.map((s, i) => (
        <div key={i} className="card space-y-2">
          {s.titulo && <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">{s.titulo}</p>}
          {s.tipo === "linhas" && (
            <div className="space-y-1 text-sm">
              {s.linhas.map((l, j) => (
                <p key={j} className={`flex justify-between gap-3 ${l.destaque ? "border-t border-carvao-100 pt-1 font-semibold text-vinho-500" : ""}`}>
                  <span className="whitespace-pre-wrap">{l.rotulo}</span>
                  <span className="text-right">{texto(l.valor)}</span>
                </p>
              ))}
            </div>
          )}
          {s.tipo === "texto" && s.paragrafos.map((p, j) => <p key={j} className="text-sm text-carvao-700">{p}</p>)}
          {s.tipo === "barras" && <GraficoBarras titulo="" barras={s.barras} />}
          {s.tipo === "tabela" && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-max text-left text-xs">
                <thead>
                  <tr className="border-b border-carvao-100 text-carvao-500">{s.colunas.map((c, j) => <th key={j} className={`px-2 py-1 font-semibold ${c.dinheiro ? "text-right" : ""}`}>{c.titulo}</th>)}</tr>
                </thead>
                <tbody>
                  {s.linhas.map((l, j) => (
                    <tr key={j} className="border-b border-carvao-100/60 align-top">
                      {l.map((c, k) => <td key={k} className={`px-2 py-1 ${s.colunas[k]?.dinheiro ? "text-right" : ""}`}>{texto(c)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {s.tipo === "fotos" && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {s.itens.map((f, j) => (
                <a key={j} href={`/api/delivery/evidence/${f.evidenceId}`} target="_blank" rel="noreferrer" className="block space-y-1 rounded-xl border border-carvao-100 p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/delivery/evidence/${f.evidenceId}`} alt={f.legenda} loading="lazy" className="h-32 w-full rounded-lg object-cover" />
                  <span className="block text-[11px] leading-snug text-carvao-700">{f.legenda}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
