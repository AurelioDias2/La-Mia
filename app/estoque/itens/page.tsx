"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { BuscaItem } from "@/components/estoque/BuscaItem";
import { api, dataBR, qtd, reais, TIPOS, UNIDADES } from "@/components/estoque/util";
import { Selo, SeloSituacao, ROTULO_PENDENCIA, Titulo, Vazio } from "@/components/estoque/ui";
import { useNivel } from "@/components/estoque/NivelContext";

type Linha = {
  id: string; internalCode: string; name: string; category: string | null; unit: string; active: boolean; controlled: boolean; fisico: string; disponivel: string; situacao: string | null; minimo: string | null;
  proximaValidade: string | null; lotes: number; pendencias: string[]; fornecedor: string | null; valorCents: number | null;
};
const SITUACOES: [string, string][] = [["ATENCAO", "Precisa de atenção"], ["SEM_ESTOQUE", "Sem estoque"], ["CRITICO", "Crítico"], ["BAIXO", "Baixo"], ["NORMAL", "Normal"], ["EXCESSIVO", "Excessivo"], ["SEM_MINIMO", "Mínimo não definido"]];

/** Consulta de estoque: uma linha por produto, com situação, próxima validade e número de lotes. */
export default function Itens() {
  const router = useRouter();
  const sp = useSearchParams();
  const { gestor } = useNivel();
  const [itens, setItens] = useState<Linha[]>([]);
  const [total, setTotal] = useState(0);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [locais, setLocais] = useState<{ id: string; name: string }[]>([]);
  const [fornecedores, setForn] = useState<{ id: string; name: string }[]>([]);
  const [f, setF] = useState({ category: "", locationId: "", supplierId: "", ativo: "ATIVOS", situacao: sp?.get("situacao") ?? "", pendencia: sp?.get("pendencia") === "1" });
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    void api<{ locais: { id: string; name: string }[] }>("locais").then((r) => r.ok && setLocais(r.data.locais));
    void api<{ fornecedores: { id: string; name: string }[] }>("fornecedores").then((r) => r.ok && setForn(r.data.fornecedores));
  }, []);
  useEffect(() => {
    setCarregando(true);
    const p = new URLSearchParams({ ativo: f.ativo });
    if (f.category) p.set("category", f.category);
    if (f.locationId) p.set("locationId", f.locationId);
    if (f.supplierId) p.set("supplierId", f.supplierId);
    if (f.situacao) p.set("situacao", f.situacao);
    if (f.pendencia) p.set("pendencia", "1");
    void api<{ itens: Linha[]; total: number; categorias: string[] }>(`consulta?${p}`).then((r) => { if (r.ok) { setItens(r.data.itens); setTotal(r.data.total); setCategorias(r.data.categorias); } setCarregando(false); });
  }, [f]);

  const sel = (k: "category" | "locationId" | "supplierId" | "situacao" | "ativo", label: string, opcoes: [string, string][]) => (
    <select className="field-input py-2 text-sm" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} aria-label={label}>{k !== "ativo" && <option value="">{label}</option>}{opcoes.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
  );
  return (
    <div className="space-y-4">
      <Titulo acao={<Link href="/estoque/itens/novo" className="btn-primary px-4 py-2 text-sm">+ Novo item</Link>}>Consulta de estoque</Titulo>
      <BuscaItem onEscolher={(i) => router.push(`/estoque/itens/${i.id}`)} onCodigoNovo={(c) => router.push(`/estoque/itens/novo?codigo=${encodeURIComponent(c)}`)} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {sel("situacao", "Toda situação", SITUACOES)}
        {sel("category", "Toda categoria", categorias.map((c) => [c, c]))}
        {sel("locationId", "Todo local", locais.map((l) => [l.id, l.name]))}
        {sel("supplierId", "Todo fornecedor", fornecedores.map((s) => [s.id, s.name]))}
        {sel("ativo", "Status", [["ATIVOS", "Ativos"], ["INATIVOS", "Inativos"], ["TODOS", "Todos"]])}
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.pendencia} onChange={(e) => setF({ ...f, pendencia: e.target.checked })} /> Só itens com pendência de cadastro (sem mínimo, sem lote ou sem validade)</label>
      {carregando ? <p className="text-sm text-[#71717A]">Carregando…</p> : (
        <ul className="space-y-2">
          <li className="text-xs text-[#71717A]">{total} item(ns){total > itens.length ? ` (mostrando ${itens.length})` : ""}</li>
          {itens.length === 0 && <li><Vazio>Nenhum item com esses filtros.</Vazio></li>}
          {itens.map((i) => (
            <li key={i.id}>
              <Link href={`/estoque/itens/${i.id}`} className="card flex items-center gap-3 py-3 transition hover:border-vinho-500">
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2"><span className="truncate text-sm font-semibold">{i.name}</span>{!i.active && <span className="text-xs text-[#71717A]">(inativo)</span>}<SeloSituacao s={i.situacao} /></span>
                  <span className="block truncate text-xs text-[#71717A]">
                    {i.internalCode} · {i.category ?? "sem categoria"} · {UNIDADES[i.unit]}{i.minimo ? ` · mín. ${qtd(i.minimo, i.unit)}` : ""}
                    {i.lotes > 0 ? ` · ${i.lotes} lote(s)` : ""}{i.proximaValidade ? ` · vence ${dataBR(i.proximaValidade)}` : ""}{i.valorCents !== null && gestor ? ` · ${reais(i.valorCents)}` : ""}
                  </span>
                  {i.pendencias.length > 0 && <span className="mt-1 flex flex-wrap gap-1">{i.pendencias.map((p) => <Selo key={p} cor="bg-violet-100 text-violet-800">{ROTULO_PENDENCIA[p]}</Selo>)}</span>}
                </span>
                <span className="text-right">
                  <span className="block text-sm font-bold">{qtd(i.disponivel, i.unit)}</span>
                  <span className="block text-[11px] text-[#71717A]">físico {qtd(i.fisico, i.unit)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
