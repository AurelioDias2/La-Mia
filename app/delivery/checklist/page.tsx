"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Item = { id: string; grupo: "DIA" | "ADMIN"; titulo: string; estado: "ok" | "pendente" | "atencao" | "info"; detalhe?: string; href?: string; acao?: string };
type Dados = { data: string; expediente: string | null; itens: Item[]; progresso: { feitos: number; total: number } };

const ICONE = { ok: "✓", pendente: "○", atencao: "⚠", info: "•" } as const;
const COR = { ok: "text-oliva-500", pendente: "text-carvao-500", atencao: "text-vinho-500", info: "text-carvao-500" } as const;

export default function ChecklistPage() {
  const [dados, setDados] = useState<Dados | undefined>(undefined);

  async function load() {
    const res = await fetch("/api/delivery/checklist");
    if (res.ok) setDados(await res.json());
  }
  useEffect(() => {
    load();
    const t = setInterval(load, 30000); // atualiza sozinho enquanto a tela está aberta
    return () => clearInterval(t);
  }, []);

  if (dados === undefined) return <p className="text-carvao-500">Carregando…</p>;
  const pct = dados.progresso.total ? Math.round((dados.progresso.feitos / dados.progresso.total) * 100) : 0;
  const lista = (g: "DIA" | "ADMIN") => dados.itens.filter((i) => i.grupo === g);

  const linha = (i: Item) => (
    <div key={i.id} className="flex gap-3 border-t border-carvao-100 py-2 first:border-0">
      <span className={`mt-0.5 w-5 shrink-0 text-center text-lg font-bold ${COR[i.estado]}`}>{ICONE[i.estado]}</span>
      <div className="min-w-0 flex-1">
        <p className={`text-sm font-semibold ${i.estado === "ok" ? "text-carvao-700" : "text-carvao-900"}`}>{i.titulo}</p>
        {i.detalhe && <p className="text-xs text-carvao-500">{i.detalhe}</p>}
        {i.href && i.acao && <Link href={i.href} className="mt-1.5 inline-block rounded-full border border-vinho-500 px-3 py-1 text-xs font-semibold text-vinho-500 hover:bg-vinho-500 hover:text-white">{i.acao}</Link>}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-vinho-500">Checklist do dia</h1>
        <p className="text-sm text-carvao-500">Tudo que precisa acontecer, na ordem. Os itens se marcam sozinhos conforme você lança.</p>
      </div>

      <div className="card space-y-2">
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold text-carvao-900">{dados.progresso.feitos} de {dados.progresso.total} etapas</span>
          <span className="text-carvao-500">{pct}%</span>
        </div>
        <div className="h-2 rounded bg-crosta-100"><div className="h-2 rounded bg-vinho-500" style={{ width: `${pct}%` }} /></div>
        <p className="text-[11px] text-carvao-500">✓ feito · ○ falta fazer · ⚠ feito, mas pede um olhar · • informação</p>
      </div>

      <div className="card">{lista("DIA").map(linha)}</div>

      {lista("ADMIN").length > 0 && (
        <div className="card">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-carvao-500">Para a Administração</p>
          {lista("ADMIN").map(linha)}
        </div>
      )}
    </div>
  );
}
