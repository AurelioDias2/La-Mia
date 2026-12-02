"use client";

import { useEffect, useState } from "react";
import { formatBRL } from "@/lib/money";
import { GRUPOS_FOTO } from "@/lib/delivery-fotos-labels";

type Foto = {
  id: string; kind: string; grupo: keyof typeof GRUPOS_FOTO; quando: string; enviadoPor: string; titulo: string; detalhe: string | null; valorCents: number | null; motoboy: string | null;
  flags: { texto: string; grave: boolean }[]; atencao: boolean; erro: boolean; cancelado: boolean; repetida: number;
};
type Dados = { de: string; ate: string; itens: Foto[]; resumo: { total: number; atencao: number; erros: number; cancelados: number } };
type Filtro = "TODAS" | "ATENCAO" | "ERROS" | "CANCELADOS";

const hojeISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const somaDias = (iso: string, n: number) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const quando = (d: string) => new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function FotosPage() {
  const [de, setDe] = useState(hojeISO());
  const [ate, setAte] = useState(hojeISO());
  const [dados, setDados] = useState<Dados | null | undefined>(undefined);
  const [filtro, setFiltro] = useState<Filtro>("TODAS");
  const [grupo, setGrupo] = useState("");
  const [motoboy, setMotoboy] = useState("");
  const [ampliada, setAmpliada] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar(d = de, a = ate) {
    setErro(null);
    const res = await fetch(`/api/delivery/fotos?de=${d}&ate=${a}`);
    if (res.status === 403) return setDados(null);
    const j = await res.json();
    if (!res.ok) { setErro(j?.message ?? "Não foi possível carregar."); return; }
    setDados(j);
  }
  useEffect(() => {
    // Link do checklist: /delivery/fotos?filtro=ATENCAO
    const f = new URLSearchParams(window.location.search).get("filtro");
    if (f === "ATENCAO" || f === "ERROS" || f === "CANCELADOS") setFiltro(f);
    carregar(); /* eslint-disable-next-line */
  }, []);

  if (dados === undefined) return <p className="text-carvao-500">Carregando…</p>;
  if (dados === null) return <div className="card"><p className="text-sm text-carvao-700">A conferência das fotos é da Administração.</p></div>;

  const motoboys = Array.from(new Set(dados.itens.map((i) => i.motoboy).filter((m): m is string => !!m))).sort();
  const lista = dados.itens.filter((i) =>
    (filtro === "TODAS" || (filtro === "ATENCAO" && i.atencao) || (filtro === "ERROS" && i.erro) || (filtro === "CANCELADOS" && i.cancelado)) &&
    (!grupo || i.grupo === grupo) && (!motoboy || i.motoboy === motoboy)
  );
  const aba = (k: Filtro, rot: string, n?: number) => (
    <button key={k} onClick={() => setFiltro(k)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${filtro === k ? "border-vinho-500 bg-vinho-500 text-white" : "border-carvao-100 bg-white text-carvao-700"}`}>{rot}{n !== undefined && ` (${n})`}</button>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-vinho-500">Conferência das fotos</h1>
        <p className="text-sm text-carvao-500">Todas as fotos que a equipe enviou, ao lado do que foi digitado. As marcadas com ⚠ pedem a sua atenção.</p>
      </div>

      <div className="card space-y-2">
        <div className="flex flex-wrap gap-2">
          {([["Hoje", 0, 0], ["Ontem", -1, -1], ["Últimos 3 dias", -2, 0], ["Últimos 7 dias", -6, 0]] as const).map(([rot, a, b]) => (
            <button key={rot} type="button" onClick={() => { const h = hojeISO(); const d1 = somaDias(h, a), d2 = somaDias(h, b); setDe(d1); setAte(d2); carregar(d1, d2); }} className="rounded-full border border-carvao-100 bg-white px-3 py-1 text-xs font-semibold text-carvao-700 hover:bg-crosta-100">{rot}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div><label className="field-label">De</label><input type="date" className="field-input" value={de} onChange={(e) => e.target.value && setDe(e.target.value)} /></div>
          <div><label className="field-label">Até</label><input type="date" className="field-input" value={ate} onChange={(e) => e.target.value && setAte(e.target.value)} /></div>
        </div>
        <button onClick={() => carregar()} className="btn-primary w-full text-sm">Ver fotos</button>
        {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      </div>

      <div className="flex flex-wrap gap-2">
        {aba("TODAS", "Todas", dados.resumo.total)}
        {aba("ATENCAO", "⚠ Pedem atenção", dados.resumo.atencao)}
        {aba("ERROS", "Pedidos errados", dados.resumo.erros)}
        {aba("CANCELADOS", "Cancelados/estornados", dados.resumo.cancelados)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <select className="field-input py-1.5 text-sm" value={grupo} onChange={(e) => setGrupo(e.target.value)}>
          <option value="">Todos os tipos</option>
          {Object.entries(GRUPOS_FOTO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className="field-input py-1.5 text-sm" value={motoboy} onChange={(e) => setMotoboy(e.target.value)}>
          <option value="">Todos os motoboys</option>
          {motoboys.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>

      {lista.length === 0 && <p className="text-sm text-carvao-500">Nenhuma foto com esses filtros.</p>}
      <div className="space-y-3">
        {lista.map((f) => (
          <div key={f.id} className={`card space-y-2 ${f.atencao ? "border-vinho-500" : ""} ${f.cancelado ? "opacity-70" : ""}`}>
            <div className="flex gap-3">
              <button type="button" onClick={() => setAmpliada(f.id)} className="shrink-0" aria-label="Ampliar foto">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/delivery/evidence/${f.id}`} alt={f.titulo} loading="lazy" className="h-24 w-24 rounded-card border border-carvao-100 object-cover" />
              </button>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-carvao-900">{f.atencao && "⚠ "}{f.titulo}</p>
                {f.detalhe && <p className="text-xs text-carvao-700">{f.detalhe}</p>}
                <p className="text-xs text-carvao-500">{quando(f.quando)} · enviada por {f.enviadoPor}{f.motoboy && ` · motoboy ${f.motoboy}`}</p>
                {f.valorCents !== null && <p className="text-sm font-semibold text-vinho-500">{formatBRL(f.valorCents)}</p>}
              </div>
            </div>
            {f.flags.length > 0 && (
              <ul className="space-y-0.5 text-xs">
                {f.flags.map((x, i) => <li key={i} className={x.grave ? "font-semibold text-vinho-500" : "text-carvao-500"}>{x.grave ? "⚠" : "•"} {x.texto}</li>)}
              </ul>
            )}
          </div>
        ))}
      </div>

      {ampliada && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/80 p-3" onClick={() => setAmpliada(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/delivery/evidence/${ampliada}`} alt="Foto ampliada" className="max-h-full max-w-full rounded-card object-contain" />
        </div>
      )}
    </div>
  );
}
