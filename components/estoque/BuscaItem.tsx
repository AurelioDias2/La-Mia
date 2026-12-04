"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Escaner } from "@/components/estoque/Escaner";
import { api, qtd } from "@/components/estoque/util";

export type ItemBusca = { id: string; internalCode: string; name: string; unit: string; type: string; category: string | null; temFoto: boolean; codigos: string[]; fornecedor: string | null; minQty: string | null; fisico: string; utilizavel: string; reservado: string; disponivel: string; abaixoMinimo: boolean; zerado: boolean; active: boolean; trackLots: boolean; codigoExato?: boolean };

/**
 * Caixa de busca (nome, apelido, código interno ou de barras — sem acento) + botão Escanear.
 * Leitor USB: digita o código e dá Enter. Código que não existe → `onCodigoNovo` (a tela abre o cadastro).
 */
export function BuscaItem({ onEscolher, onCodigoNovo, placeholder = "Buscar item ou ler código", autoFoco = false, tipos, compacta = false }: { compacta?: boolean; onEscolher: (i: ItemBusca) => void; onCodigoNovo?: (codigo: string) => void; placeholder?: string; autoFoco?: boolean; tipos?: string[] }) {
  const [q, setQ] = useState("");
  const [lista, setLista] = useState<ItemBusca[]>([]);
  const [scan, setScan] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => { if (autoFoco) ref.current?.focus(); }, [autoFoco]);
  useEffect(() => {
    const t = q.trim();
    if (!t) { setLista([]); return; }
    const mine = ++seq.current;
    const id = setTimeout(async () => {
      const r = await api<{ itens: ItemBusca[] }>(`itens?q=${encodeURIComponent(t)}&limite=12`);
      if (mine === seq.current && r.ok) setLista(tipos ? r.data.itens.filter((i) => tipos.includes(i.type)) : r.data.itens);
    }, 200);
    return () => clearTimeout(id);
  }, [q, tipos]);

  const aoCodigo = useCallback(async (codigo: string) => {
    setScan(false); setAviso(null);
    const r = await api<{ item: ItemBusca | null }>(`codigo?code=${encodeURIComponent(codigo)}`);
    if (r.ok && r.data.item) { setQ(""); setLista([]); onEscolher(r.data.item); return; }
    if (onCodigoNovo) { onCodigoNovo(codigo); return; }
    setAviso(`O código ${codigo} ainda não está cadastrado.`);
    setQ(codigo);
  }, [onEscolher, onCodigoNovo]);

  return (
    <div className={compacta ? "relative" : "space-y-2"}>
      <div className="flex gap-2">
        <input
          ref={ref} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className={`field-input flex-1 ${compacta ? "py-2 text-sm" : "text-base"}`} autoComplete="off" enterKeyHint="search"
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            const t = q.trim();
            if (!t) return;
            if (lista[0]?.codigoExato) { onEscolher(lista[0]); setQ(""); setLista([]); return; } // leitor USB: código exato cai direto no item
            if (/^\d{6,}$/.test(t)) void aoCodigo(t);
            else if (lista.length === 1) { onEscolher(lista[0]); setQ(""); setLista([]); }
          }}
        />
        <button type="button" onClick={() => setScan(true)} className={`btn-primary whitespace-nowrap ${compacta ? "px-3 py-2" : "px-4"}`} aria-label="Escanear código">📷{compacta ? "" : " Escanear"}</button>
      </div>
      {aviso && <p className={`text-sm text-vinho-700 ${compacta ? "absolute left-0 top-full mt-1 rounded bg-white p-2 shadow" : ""}`}>{aviso}</p>}
      {lista.length > 0 && (
        <ul className={`divide-y divide-carvao-100 overflow-hidden rounded-xl border border-carvao-100 bg-white ${compacta ? "absolute left-0 right-0 top-full z-50 mt-1 max-h-96 overflow-y-auto shadow-lg" : ""}`}>
          {lista.map((i) => (
            <li key={i.id}>
              <button type="button" onClick={() => { onEscolher(i); setQ(""); setLista([]); }} className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left hover:bg-crosta-100">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-carvao-900">{i.name}</span>
                  <span className="block text-xs text-carvao-500">{i.internalCode}{i.category ? ` · ${i.category}` : ""}</span>
                </span>
                <span className={`whitespace-nowrap text-sm font-semibold ${i.zerado ? "text-red-700" : i.abaixoMinimo ? "text-amber-700" : "text-carvao-700"}`}>{qtd(i.disponivel, i.unit)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.trim() && lista.length === 0 && onCodigoNovo && (
        <button type="button" onClick={() => onCodigoNovo(q.trim())} className={`btn-secondary w-full text-sm ${compacta ? "absolute left-0 right-0 top-full z-50 mt-1" : ""}`}>Nada encontrado — cadastrar “{q.trim()}” como item novo</button>
      )}
      {scan && <Escaner onCodigo={aoCodigo} onFechar={() => setScan(false)} />}
    </div>
  );
}
