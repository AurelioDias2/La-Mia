"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, hojeISO, reais } from "@/components/estoque/util";
import { SeloSituacao, Titulo, Vazio } from "@/components/estoque/ui";

type Ind = { valor: number; href: string; entradas?: number; saidas?: number; quantidade?: number };
type P = {
  periodo: { de: string; ate: string };
  indicadores: Record<string, Ind>;
  situacao: { situacao: string; rotulo: string; quantidade: number }[];
  maisConsumidos: { itemId: string; nome: string; quantidade: string }[];
  perdasPorMotivo: { motivo: string; rotulo: string; quantidade: number; valorCents: number }[];
  atencao: { itemId: string; nome: string; situacao: string; disponivel: string; unidade: string }[];
  valorPorCategoria: { categoria: string; valorCents: number }[];
};
const CARTOES: [string, string, boolean?][] = [
  ["valorEstoqueCents", "Valor em estoque", true], ["itensAtivos", "Itens ativos"], ["semEstoque", "Sem estoque"], ["criticos", "Críticos"], ["baixos", "Abaixo do mínimo"], ["excessivos", "Excessivos"],
  ["vencendoEm15Dias", "Vencem em 15 dias"], ["semMinimo", "Sem mínimo definido"], ["notasAguardando", "Notas aguardando"], ["baixasPendentes", "Baixas pendentes"], ["perdasPendentes", "Perdas a aprovar"], ["correcoesPendentes", "Correções a aprovar"],
  ["contagensEmRevisao", "Contagens em revisão"], ["perdasNoPeriodoCents", "Perdas no período", true],
];

export default function Painel() {
  const [de, setDe] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 29); return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(d); });
  const [ate, setAte] = useState(hojeISO());
  const [f, setF] = useState({ category: "", locationId: "", supplierId: "" });
  const [locais, setLocais] = useState<{ id: string; name: string }[]>([]);
  const [forn, setForn] = useState<{ id: string; name: string }[]>([]);
  const [cats, setCats] = useState<string[]>([]);
  const [p, setP] = useState<P | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    void api<{ locais: { id: string; name: string }[] }>("locais").then((r) => r.ok && setLocais(r.data.locais));
    void api<{ fornecedores: { id: string; name: string }[] }>("fornecedores").then((r) => r.ok && setForn(r.data.fornecedores));
    void api<{ categorias: string[] }>("consulta").then((r) => r.ok && setCats(r.data.categorias));
  }, []);
  useEffect(() => {
    const q = new URLSearchParams({ de, ate });
    for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
    setP(null); setErro(null);
    void api<P>(`painel?${q}`).then((r) => (r.ok ? setP(r.data) : setErro(r.message)));
  }, [de, ate, f]);

  const maxPerda = Math.max(1, ...(p?.perdasPorMotivo.map((x) => x.valorCents) ?? [1]));
  const maxCat = Math.max(1, ...(p?.valorPorCategoria.map((x) => x.valorCents) ?? [1]));
  return (
    <div className="space-y-4">
      <Titulo>Painel da Administração</Titulo>
      <section className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="block"><span className="field-label">De</span><input type="date" className="field-input" value={de} onChange={(e) => setDe(e.target.value)} /></label>
        <label className="block"><span className="field-label">Até</span><input type="date" className="field-input" value={ate} onChange={(e) => setAte(e.target.value)} /></label>
        <label className="block"><span className="field-label">Categoria</span><select className="field-input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">Todas</option>{cats.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="block"><span className="field-label">Setor / local</span><select className="field-input" value={f.locationId} onChange={(e) => setF({ ...f, locationId: e.target.value })}><option value="">Todos</option>{locais.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <label className="block"><span className="field-label">Fornecedor</span><select className="field-input" value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })}><option value="">Todos</option>{forn.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      </section>
      {erro && <p role="alert" className="card text-sm text-red-700">{erro}</p>}
      {!p && !erro && <p className="text-sm text-[#71717A]">Carregando…</p>}
      {p && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {CARTOES.map(([k, rot, dinheiro]) => {
              const i = p.indicadores[k];
              if (!i) return null;
              return <Link key={k} href={i.href} className="card py-3 transition hover:border-[#722F37]"><p className="text-[11px] uppercase tracking-wide text-[#71717A]">{rot}</p><p className="text-xl font-bold">{dinheiro ? reais(i.valor) : i.valor}</p><p className="text-[11px] font-semibold text-[#722F37]">ver detalhes →</p></Link>;
            })}
            <Link href={p.indicadores.movimentacoes.href} className="card py-3 hover:border-[#722F37]"><p className="text-[11px] uppercase tracking-wide text-[#71717A]">Movimentações no período</p><p className="text-xl font-bold">{p.indicadores.movimentacoes.valor}</p><p className="text-[11px] text-[#71717A]">{p.indicadores.movimentacoes.entradas} entradas · {p.indicadores.movimentacoes.saidas} saídas</p></Link>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="card space-y-2"><h2 className="text-base font-semibold">Precisa de atenção</h2>
              {p.atencao.length === 0 ? <Vazio>Nada abaixo do mínimo.</Vazio> : <ul className="divide-y divide-[#E4E4E7]">{p.atencao.map((a) => <li key={a.itemId}><Link href={`/estoque/itens/${a.itemId}`} className="flex items-center justify-between gap-2 py-2 text-sm"><span className="truncate">{a.nome}</span><SeloSituacao s={a.situacao} /></Link></li>)}</ul>}
            </section>
            <section className="card space-y-2"><h2 className="text-base font-semibold">Mais consumidos no período</h2>
              {p.maisConsumidos.length === 0 ? <Vazio>Sem consumo no período.</Vazio> : <ul className="divide-y divide-[#E4E4E7]">{p.maisConsumidos.map((m) => <li key={m.itemId}><Link href={`/estoque/itens/${m.itemId}`} className="flex justify-between gap-2 py-2 text-sm"><span className="truncate">{m.nome}</span><b>{Number(m.quantidade).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}</b></Link></li>)}</ul>}
            </section>
            <section className="card space-y-2"><h2 className="text-base font-semibold">Perdas por motivo</h2>
              {p.perdasPorMotivo.length === 0 ? <Vazio>Nenhuma perda no período.</Vazio> : p.perdasPorMotivo.map((m) => <div key={m.motivo} className="text-sm"><div className="flex justify-between"><span>{m.rotulo} ({m.quantidade})</span><b>{reais(m.valorCents)}</b></div><div className="h-2 rounded bg-[#F1F1F4]"><div className="h-2 rounded bg-[#722F37]" style={{ width: `${(m.valorCents / maxPerda) * 100}%` }} /></div></div>)}
            </section>
            <section className="card space-y-2"><h2 className="text-base font-semibold">Valor em estoque por categoria</h2>
              {p.valorPorCategoria.length === 0 ? <Vazio>Sem itens.</Vazio> : p.valorPorCategoria.map((m) => <div key={m.categoria} className="text-sm"><div className="flex justify-between"><span>{m.categoria}</span><b>{reais(m.valorCents)}</b></div><div className="h-2 rounded bg-[#F1F1F4]"><div className="h-2 rounded bg-[#722F37]" style={{ width: `${(m.valorCents / maxCat) * 100}%` }} /></div></div>)}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
