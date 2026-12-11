"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { BuscaItem } from "@/components/estoque/BuscaItem";
import { DocumentoView } from "@/components/DocumentoView";
import { api, hojeISO, TIPOS } from "@/components/estoque/util";
import { useNivel } from "@/components/estoque/NivelContext";
import type { Documento } from "@/lib/exportacao";

const REL: [string, string][] = [["itens", "Itens cadastrados"], ["posicao", "Posição do estoque"], ["reposicao", "Baixo estoque e reposição"], ["kardex", "Kardex (movimentos do item)"], ["fechamento", "Fechamento diário"], ["producao", "Produção"], ["validade", "Validade e rastreabilidade"], ["compras", "Compras e inventário"], ["abc", "Curva ABC (o que mais consome valor)"], ["giro", "Giro de estoque"], ["cobertura", "Cobertura (quantos dias dura)"], ["acuracidade", "Acurácia do inventário"], ["capital", "Capital parado no estoque"], ["perdas", "Perdas por motivo e item"], ["destinos", "Saídas por destino (para onde foi)"], ["previsao", "Previsão de ruptura e compra"]];
const SO_GESTOR = ["abc", "capital"]; // mostram valores em dinheiro
const USA: Record<string, string[]> = {
  itens: ["categoria", "tipo", "fornecedor"], posicao: ["ate", "categoria", "tipo", "fornecedor", "local"], reposicao: [], kardex: ["periodo", "item", "local"], fechamento: ["ate", "local", "categoria", "tipo"],
  producao: ["periodo", "item"], validade: ["periodo", "dias", "categoria", "tipo"], compras: ["periodo", "fornecedor"],
  abc: ["periodo", "categoria", "tipo"], giro: ["periodo", "categoria", "tipo", "local"], cobertura: ["categoria", "tipo", "local"], acuracidade: ["periodo", "local"], capital: ["categoria", "tipo", "local"], perdas: ["periodo", "item", "categoria"], previsao: ["dias", "categoria", "tipo", "local"],
};

function Conteudo() {
  const sp = useSearchParams();
  const { gestor } = useNivel();
  const lista = REL.filter(([v]) => gestor || !SO_GESTOR.includes(v));
  const [id, setId] = useState(sp.get("id") && REL.some((r) => r[0] === sp.get("id")) ? sp.get("id")! : "posicao");
  const [f, setF] = useState({ de: "", ate: "", categoria: "", tipo: "", supplierId: "", locationId: "", dias: "30", itemId: sp.get("itemId") ?? "", itemNome: "" });
  const [doc, setDoc] = useState<Documento | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [texto, setTexto] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [locais, setLocais] = useState<{ id: string; name: string }[]>([]);
  const [forn, setForn] = useState<{ id: string; name: string }[]>([]);
  const [cats, setCats] = useState<string[]>([]);

  useEffect(() => {
    void api<{ locais: { id: string; name: string }[] }>("locais").then((r) => r.ok && setLocais(r.data.locais));
    void api<{ fornecedores: { id: string; name: string }[] }>("fornecedores").then((r) => r.ok && setForn(r.data.fornecedores));
    void api<{ categorias: string[] }>("itens?limite=1").then((r) => r.ok && setCats(r.data.categorias));
    if (f.itemId) void api<{ item: { name: string } }>(`itens/${f.itemId}`).then((r) => r.ok && setF((x) => ({ ...x, itemNome: r.data.item.name })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const qs = useCallback((formato: string) => {
    const p = new URLSearchParams({ id, formato });
    if (f.de) p.set("de", f.de); if (f.ate) p.set("ate", f.ate); if (f.categoria) p.set("category", f.categoria); if (f.tipo) p.set("type", f.tipo);
    if (f.supplierId) p.set("supplierId", f.supplierId); if (f.locationId) p.set("locationId", f.locationId); if (f.itemId) p.set("itemId", f.itemId); if (id === "validade" || id === "previsao") p.set("diasValidade", f.dias);
    return p.toString();
  }, [id, f]);

  useEffect(() => {
    setCarregando(true); setErro(null); setTexto(null);
    void api<{ documento: Documento }>(`relatorios?${qs("json")}`).then((r) => { if (r.ok) setDoc(r.data.documento); else { setDoc(null); setErro(r.message); } setCarregando(false); });
  }, [qs]);

  async function mensagem() { const r = await api<{ texto: string }>(`relatorios?${qs("texto")}`); if (r.ok) setTexto(r.data.texto); else setErro(r.message); }
  const usa = USA[id] ?? [];
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold text-vinho-500">Relatórios</h1>
      <div className="card space-y-3">
        <select className="field-input" value={id} onChange={(e) => setId(e.target.value)}>{lista.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        <div className="grid grid-cols-2 gap-2">
          {usa.includes("periodo") && <><label className="block"><span className="field-label">De</span><input type="date" className="field-input" value={f.de} max={hojeISO()} onChange={(e) => setF({ ...f, de: e.target.value })} /></label><label className="block"><span className="field-label">Até</span><input type="date" className="field-input" value={f.ate} max={hojeISO()} onChange={(e) => setF({ ...f, ate: e.target.value })} /></label></>}
          {usa.includes("ate") && <label className="block"><span className="field-label">{id === "posicao" ? "Data de referência" : "Dia"}</span><input type="date" className="field-input" value={f.ate} max={hojeISO()} onChange={(e) => setF({ ...f, ate: e.target.value })} /></label>}
          {usa.includes("categoria") && <select className="field-input self-end" value={f.categoria} onChange={(e) => setF({ ...f, categoria: e.target.value })}><option value="">Todas as categorias</option>{cats.map((c) => <option key={c} value={c}>{c}</option>)}</select>}
          {usa.includes("tipo") && <select className="field-input self-end" value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}><option value="">Todos os tipos</option>{Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
          {usa.includes("fornecedor") && <select className="field-input self-end" value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })}><option value="">Todos os fornecedores</option>{forn.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
          {usa.includes("local") && locais.length > 1 && <select className="field-input self-end" value={f.locationId} onChange={(e) => setF({ ...f, locationId: e.target.value })}><option value="">Todos os locais</option>{locais.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
          {usa.includes("dias") && <label className="block"><span className="field-label">{id === "previsao" ? "Cobrir quantos dias" : "Vencendo em até (dias)"}</span><input className="field-input" inputMode="numeric" value={f.dias} onChange={(e) => setF({ ...f, dias: e.target.value })} /></label>}
        </div>
        {usa.includes("item") && (
          <div className="space-y-2">
            {f.itemId ? <p className="text-sm">Item: <b>{f.itemNome || f.itemId}</b> <button className="text-xs font-semibold text-vinho-500 underline" onClick={() => setF({ ...f, itemId: "", itemNome: "" })}>trocar</button></p> : <BuscaItem onEscolher={(i) => setF({ ...f, itemId: i.id, itemNome: i.name })} placeholder="Escolha o item" />}
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <a className="btn-secondary text-center text-sm" href={`/api/estoque/relatorios?${qs("csv")}`}>CSV</a>
        <a className="btn-secondary text-center text-sm" href={`/api/estoque/relatorios?${qs("xlsx")}`}>Excel</a>
        <a className="btn-secondary text-center text-sm" href={`/api/estoque/relatorios?${qs("pdf")}`} target="_blank" rel="noreferrer">PDF (imprimir)</a>
        <button className="btn-secondary text-sm" onClick={() => void mensagem()}>Mensagem</button>
      </div>
      <p className="text-xs text-carvao-500">A exportação leva todas as linhas do filtro escolhido (não só o que aparece na tela).</p>
      {texto && <textarea readOnly rows={10} className="field-input font-mono text-xs" value={texto} onFocus={(e) => e.currentTarget.select()} />}
      {carregando && <p className="text-sm text-carvao-500">Gerando…</p>}
      {erro && <p className="card text-sm text-red-700">{erro}</p>}
      {doc && !carregando && (
        <div className="space-y-3">
          <div><h2 className="font-display text-xl font-semibold text-vinho-500">{doc.titulo}</h2>{doc.subtitulo && <p className="text-xs text-carvao-500">{doc.subtitulo}</p>}</div>
          <DocumentoView doc={doc} />
        </div>
      )}
    </div>
  );
}
export default function Relatorios() { return <Suspense><Conteudo /></Suspense>; }
