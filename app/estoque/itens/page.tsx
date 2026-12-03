"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BuscaItem, type ItemBusca } from "@/components/estoque/BuscaItem";
import { api, qtd, reais, TIPOS, UNIDADES } from "@/components/estoque/util";

type Linha = ItemBusca & { costCents: number | null };
export default function Itens() {
  const router = useRouter();
  const [itens, setItens] = useState<Linha[]>([]);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [locais, setLocais] = useState<{ id: string; name: string }[]>([]);
  const [fornecedores, setForn] = useState<{ id: string; name: string }[]>([]);
  const [f, setF] = useState({ type: "", category: "", locationId: "", supplierId: "", ativo: "ATIVOS", filtro: "" });
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    void api<{ locais: { id: string; name: string }[] }>("locais").then((r) => r.ok && setLocais(r.data.locais));
    void api<{ fornecedores: { id: string; name: string }[] }>("fornecedores").then((r) => r.ok && setForn(r.data.fornecedores));
  }, []);
  useEffect(() => {
    setCarregando(true);
    const p = new URLSearchParams({ ativo: f.ativo, limite: "300" });
    if (f.type) p.set("type", f.type); if (f.category) p.set("category", f.category); if (f.locationId) p.set("locationId", f.locationId); if (f.supplierId) p.set("supplierId", f.supplierId);
    if (f.filtro === "zerados") p.set("zerados", "1"); if (f.filtro === "abaixo") p.set("abaixoMinimo", "1");
    void api<{ itens: Linha[]; categorias: string[] }>(`itens?${p}`).then((r) => { if (r.ok) { setItens(r.data.itens); setCategorias(r.data.categorias); } setCarregando(false); });
  }, [f]);

  const sel = (k: keyof typeof f, label: string, opcoes: [string, string][]) => (
    <select className="field-input py-2 text-sm" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} aria-label={label}><option value="">{label}</option>{opcoes.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
  );
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-vinho-500">Itens</h1>
        <Link href="/estoque/itens/novo" className="btn-primary px-4 text-sm">+ Novo item</Link>
      </div>
      <BuscaItem onEscolher={(i) => router.push(`/estoque/itens/${i.id}`)} onCodigoNovo={(c) => router.push(`/estoque/itens/novo?codigo=${encodeURIComponent(c)}`)} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {sel("type", "Todos os tipos", Object.entries(TIPOS))}
        {sel("category", "Todas as categorias", categorias.map((c) => [c, c]))}
        {sel("locationId", "Todos os locais", locais.map((l) => [l.id, l.name]))}
        {sel("supplierId", "Todos os fornecedores", fornecedores.map((s) => [s.id, s.name]))}
        <select className="field-input py-2 text-sm" value={f.filtro} onChange={(e) => setF({ ...f, filtro: e.target.value })}><option value="">Todos os saldos</option><option value="zerados">Só zerados</option><option value="abaixo">Só abaixo do mínimo</option></select>
        <select className="field-input py-2 text-sm" value={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.value })}><option value="ATIVOS">Ativos</option><option value="INATIVOS">Inativos</option><option value="TODOS">Todos</option></select>
      </div>
      {carregando ? <p className="text-sm text-carvao-500">Carregando…</p> : (
        <ul className="space-y-2">
          {itens.length === 0 && <li className="card text-sm text-carvao-500">Nenhum item com esses filtros.</li>}
          {itens.map((i) => (
            <li key={i.id}>
              <Link href={`/estoque/itens/${i.id}`} className="card flex items-center gap-3 py-3 transition hover:border-vinho-500">
                {i.temFoto ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={`/api/estoque/itens/${i.id}/foto?thumb=1`} alt="" className="h-12 w-12 flex-none rounded-lg object-cover" /> : <span className="flex h-12 w-12 flex-none items-center justify-center rounded-lg bg-crosta-100 text-xl">📦</span>}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{i.name}{!i.active && <span className="ml-2 text-xs text-carvao-500">(inativo)</span>}</span>
                  <span className="block truncate text-xs text-carvao-500">{i.internalCode} · {TIPOS[i.type]} · {UNIDADES[i.unit]}{i.minQty ? ` · mín. ${qtd(i.minQty, i.unit)}` : ""}{i.costCents !== null ? ` · ${reais(i.costCents)}` : ""}</span>
                </span>
                <span className="text-right">
                  <span className={`block text-sm font-bold ${i.zerado ? "text-red-700" : i.abaixoMinimo ? "text-amber-700" : "text-carvao-900"}`}>{qtd(i.fisico, i.unit)}</span>
                  <span className="block text-[11px] text-carvao-500">disp. {qtd(i.disponivel, i.unit)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
