"use client";

import { useCallback, useEffect, useState } from "react";
import { BuscaItem } from "@/components/estoque/BuscaItem";
import { api, dataBR, horaBR, qtd } from "@/components/estoque/util";
import { useNivel } from "@/components/estoque/NivelContext";
import { avisar, confirmarAcao } from "@/lib/dialogo";
import { BotaoExcluir } from "@/components/estoque/Solicitar";

type Resumo = { id: string; numero: number; status: string; local: string; categoria: string | null; aberta: string; itens: number; tipo: string; cega: boolean; contadas: number; acuracia: number | null };
type Linha = { itemId: string; nome: string; unidade: string; codigo: string; esperado: string | null; atual: string | null; contado: string | null; diferenca: string | null; mudouDuranteContagem: boolean; recontagemPedida: boolean; precisaRecontar: boolean; primeiraContagem: string | null; movimentosDesdeInicio: { quando: string; quantity: string; motivo: string | null }[]; aprovado: boolean };
type Detalhe = { id: string; numero: number; status: string; local: string; categoria: string | null; tipo: string; cega: boolean; linhas: Linha[]; contadas: number; comDiferenca: number | null; acuracia: { contadas: number; certas: number; pct: number | null } | null };
const TIPO: Record<string, string> = { GERAL: "Geral", PARCIAL: "Parcial", ROTATIVA: "Rotativa" };
const ST: Record<string, string> = { ABERTA: "Em andamento", EM_REVISAO: "Em revisão", APLICADA: "Encerrada", CANCELADA: "Cancelada" };

export default function Inventario() {
  const { gestor } = useNivel();
  const [lista, setLista] = useState<Resumo[]>([]);
  const [det, setDet] = useState<Detalhe | null>(null);
  const [locais, setLocais] = useState<{ id: string; name: string }[]>([]);
  const [local, setLocal] = useState("");
  const [categoria, setCategoria] = useState("");
  const [categorias, setCategorias] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [filtro, setFiltro] = useState("");
  const [vals, setVals] = useState<Record<string, string>>({});
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [tipo, setTipo] = useState<"GERAL" | "PARCIAL" | "ROTATIVA">("GERAL");
  const [cega, setCega] = useState(false);
  const [qtdRot, setQtdRot] = useState("20");
  const [escolhidos, setEscolhidos] = useState<{ id: string; name: string }[]>([]);

  const carregarLista = useCallback(async () => { const r = await api<{ contagens: Resumo[] }>("inventario"); if (r.ok) setLista(r.data.contagens); }, []);
  const abrir = useCallback(async (id: string) => {
    const r = await api<Detalhe>(`inventario/${id}`);
    if (!r.ok) { setMsg({ ok: false, t: r.message ?? "" }); return; }
    setDet(r.data); setSel(new Set()); setVals({});
  }, []);
  useEffect(() => {
    void carregarLista();
    void api<{ locais: { id: string; name: string }[] }>("locais").then((r) => { if (r.ok) { setLocais(r.data.locais); setLocal(r.data.locais[0]?.id ?? ""); } });
    void api<{ categorias: string[] }>("itens?limite=1").then((r) => r.ok && setCategorias(r.data.categorias));
  }, [carregarLista]);

  async function nova() {
    const r = await api<{ id: string }>("inventario", { corpo: { locationId: local || null, category: categoria || null, kind: tipo, blind: cega, itemIds: tipo === "PARCIAL" ? escolhidos.map((i) => i.id) : undefined, quantidade: tipo === "ROTATIVA" ? Number(qtdRot) || 20 : undefined } });
    if (!r.ok) { setMsg({ ok: false, t: r.message ?? "" }); return; }
    setMsg(null); setEscolhidos([]); await carregarLista(); await abrir(r.data.id);
  }
  async function contar(l: Linha) {
    const v = vals[l.itemId];
    if (v === undefined || v.trim() === "" || !det) return;
    const r = await api(`inventario/${det.id}`, { corpo: { acao: "contar", itemId: l.itemId, quantity: v } });
    if (!r.ok) { setMsg({ ok: false, t: r.message ?? "" }); return; }
    setMsg(null); await abrir(det.id);
  }
  async function aplicar() {
    if (!det || sel.size === 0) return;
    if (!(await confirmarAcao(`Aprovar o ajuste de ${sel.size} item(ns)? O saldo do sistema passa a ser o que foi contado (fica um movimento de ajuste no histórico).`, { botao: "Aprovar ajustes" }))) return;
    const r = await api<{ ajustados: unknown[]; encerrada: boolean }>(`inventario/${det.id}`, { corpo: { acao: "aplicar", aprovar: [...sel], encerrar: false } });
    if (!r.ok) { void avisar(r.message ?? "", "Não foi possível ajustar"); return; }
    setMsg({ ok: true, t: `${r.data.ajustados.length} ajuste(s) aplicado(s).` });
    await abrir(det.id); await carregarLista();
  }
  async function recontar() {
    if (!det || sel.size === 0) return;
    const r = await api(`inventario/${det.id}`, { corpo: { acao: "recontar", itemIds: [...sel] } });
    if (!r.ok) { void avisar(r.message ?? "", "Não foi possível pedir a recontagem"); return; }
    setMsg({ ok: true, t: `Recontagem pedida para ${sel.size} item(ns). Quem conta vai ver o aviso.` });
    await abrir(det.id);
  }
  async function encerrar(cancelar: boolean) {
    if (!det) return;
    if (!(await confirmarAcao(cancelar ? "Cancelar essa contagem? Nada será ajustado." : "Encerrar a contagem? O que não foi aprovado não muda o saldo.", { perigo: cancelar, botao: cancelar ? "Cancelar contagem" : "Encerrar" }))) return;
    const r = cancelar ? await api(`inventario/${det.id}`, { corpo: { acao: "cancelar" } }) : await api(`inventario/${det.id}`, { corpo: { acao: "encerrar" } });
    if (!r.ok) { void avisar(r.message ?? ""); return; }
    setDet(null); await carregarLista();
  }

  if (det) {
    const fecha = ["APLICADA", "CANCELADA"].includes(det.status);
    const linhas = det.linhas.filter((l) => !filtro.trim() || `${l.nome} ${l.codigo}`.toLowerCase().includes(filtro.trim().toLowerCase()));
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <button className="text-sm font-semibold text-vinho-500" onClick={() => { setDet(null); void carregarLista(); }}>← Contagens</button>
          {det.status !== "APLICADA" && <BotaoExcluir tipo="EXCLUIR_INVENTARIO" id={det.id} nome={`Contagem #${det.numero}`} aoConcluir={() => { setDet(null); void carregarLista(); }} />}
        </div>
        <h1 className="font-display text-2xl font-semibold text-vinho-500">Contagem #{det.numero} · {det.local}{det.categoria ? ` · ${det.categoria}` : ""} <span className="text-sm font-normal text-carvao-500">({TIPO[det.tipo] ?? det.tipo}{det.cega ? ", cega" : ""})</span></h1>
        <p className="text-sm text-carvao-500">{ST[det.status]} · {det.contadas} de {det.linhas.length} contados{det.comDiferenca !== null ? ` · ${det.comDiferenca} com diferença` : ""}. {!fecha && (det.cega ? "Contagem cega: conte o que está na prateleira e digite. O saldo do sistema fica escondido de quem conta." : "Conte o que está na prateleira e digite. A diferença aparece na hora; só o Gestor aprova o ajuste.")}</p>
        {det.acuracia && det.acuracia.pct !== null && <p className="card text-sm font-semibold">Acurácia da primeira contagem: {det.acuracia.pct.toString().replace(".", ",")}% ({det.acuracia.certas} de {det.acuracia.contadas} itens bateram com o sistema)</p>}
        {msg && <p className={`card text-sm font-semibold ${msg.ok ? "border-green-300 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>{msg.t}</p>}
        <input className="field-input" placeholder="Filtrar por nome ou código" value={filtro} onChange={(e) => setFiltro(e.target.value)} />
        <ul className="space-y-2">
          {linhas.map((l) => {
            const dif = l.diferenca !== null ? Number(l.diferenca) : null;
            return (
              <li key={l.itemId} className={`card space-y-2 ${l.precisaRecontar ? "border-amber-400" : ""}`}>
                <p className="flex justify-between gap-3 text-sm font-semibold"><span>{l.nome}<span className="block text-xs font-normal text-carvao-500">{l.codigo}{l.atual !== null ? ` · sistema: ${qtd(l.atual, l.unidade)}` : ""}</span></span>
                  {gestor && !fecha && l.contado !== null && !l.aprovado && <label className="flex items-center gap-1 text-xs font-semibold"><input type="checkbox" checked={sel.has(l.itemId)} onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(l.itemId); else n.delete(l.itemId); return n; })} /> aprovar</label>}
                  {l.aprovado && <span className="text-xs font-bold text-green-700">✔ ajustado</span>}</p>
                {!fecha && (
                  <div className="flex items-center gap-2">
                    <input className="field-input flex-1" inputMode="decimal" placeholder={l.contado !== null ? `Contado: ${qtd(l.contado, l.unidade)} (digite para recontar)` : `Quanto tem? (${l.unidade.toLowerCase()})`} value={vals[l.itemId] ?? ""} onChange={(e) => setVals({ ...vals, [l.itemId]: e.target.value })} onBlur={() => void contar(l)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
                  </div>
                )}
                {l.contado !== null && (dif === null
                  ? <p className="text-sm font-bold text-carvao-700">Contado {qtd(l.contado, l.unidade)}</p>
                  : <p className={`text-sm font-bold ${dif === 0 ? "text-green-700" : "text-red-700"}`}>Contado {qtd(l.contado, l.unidade)} · {dif === 0 ? "bate com o sistema" : `diferença ${dif > 0 ? "+" : ""}${qtd(l.diferenca, l.unidade)}`}</p>)}
                {l.primeiraContagem !== null && <p className="text-xs text-carvao-500">Primeira contagem: {qtd(l.primeiraContagem, l.unidade)}</p>}
                {l.recontagemPedida && <p className="rounded-lg bg-amber-50 p-2 text-xs font-semibold text-amber-900">⚠ O Gestor pediu para contar de novo. Confira a prateleira e digite a quantidade.</p>}
                {l.mudouDuranteContagem && (
                  <div className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
                    ⚠ {l.esperado !== null && l.atual !== null ? `O saldo mudou depois que você contou (era ${qtd(l.esperado, l.unidade)}, agora ${qtd(l.atual, l.unidade)}).` : "O estoque foi movimentado depois da sua contagem."} Conte de novo antes de ajustar.
                    {l.movimentosDesdeInicio.map((m, i) => <span key={i} className="block">• {horaBR(m.quando)}: {Number(m.quantity) > 0 ? "+" : ""}{qtd(m.quantity, l.unidade)} {m.motivo ? `(${m.motivo.replace(/_/g, " ").toLowerCase()})` : ""}</span>)}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {!fecha && gestor && (
          <div className="sticky bottom-3 grid grid-cols-2 gap-2 rounded-2xl bg-white p-2 shadow-lg sm:grid-cols-4">
            <button className="btn-primary text-sm" disabled={sel.size === 0} onClick={() => void aplicar()}>Aprovar ajustes ({sel.size})</button>
            <button className="btn-secondary text-sm" disabled={sel.size === 0} onClick={() => void recontar()}>Pedir recontagem</button>
            <button className="btn-secondary text-sm" onClick={() => void encerrar(false)}>Encerrar</button>
            <button className="btn-secondary text-sm text-red-700" onClick={() => void encerrar(true)}>Cancelar</button>
          </div>
        )}
        {!fecha && !gestor && <p className="text-xs text-carvao-500">Depois de contar, avise o Gestor para aprovar os ajustes.</p>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold text-vinho-500">Inventário (contagem física)</h1>
      <div className="card space-y-3">
        <p className="field-label">Começar uma contagem</p>
        <select className="field-input" value={tipo} onChange={(e) => setTipo(e.target.value as typeof tipo)} aria-label="Tipo de contagem">
          <option value="GERAL">Geral — todos os itens</option><option value="PARCIAL">Parcial — só itens que eu escolher</option><option value="ROTATIVA">Rotativa — os que estão há mais tempo sem contar</option>
        </select>
        {tipo === "ROTATIVA" && <label className="block text-sm">Quantos itens contar hoje<input className="field-input mt-1" inputMode="numeric" value={qtdRot} onChange={(e) => setQtdRot(e.target.value)} /></label>}
        {tipo === "PARCIAL" && (
          <div className="space-y-2">
            <BuscaItem compacta placeholder="Buscar item para contar" onEscolher={(i) => setEscolhidos((l) => (l.some((x) => x.id === i.id) ? l : [...l, { id: i.id, name: i.name }]))} />
            <div className="flex flex-wrap gap-1">{escolhidos.map((i) => <button key={i.id} className="rounded-full bg-carvao-100 px-2.5 py-1 text-xs font-semibold" onClick={() => setEscolhidos((l) => l.filter((x) => x.id !== i.id))}>{i.name} ✕</button>)}</div>
          </div>
        )}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={cega} onChange={(e) => setCega(e.target.checked)} /><span><b>Contagem cega</b> — quem conta não vê o saldo do sistema (evita contar “o que o sistema diz”).</span></label>
        {locais.length > 1 && <select className="field-input" value={local} onChange={(e) => setLocal(e.target.value)}>{locais.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
        <select className="field-input" value={categoria} onChange={(e) => setCategoria(e.target.value)}><option value="">Todas as categorias</option>{categorias.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        <button className="btn-primary" onClick={() => void nova()}>Abrir contagem</button>
      </div>
      {msg && <p className={`card text-sm font-semibold ${msg.ok ? "text-green-800" : "text-red-800"}`}>{msg.t}</p>}
      {lista.map((c) => (
        <button key={c.id} onClick={() => void abrir(c.id)} className="card flex w-full items-center justify-between gap-3 text-left hover:border-vinho-500">
          <span className="text-sm font-semibold">#{c.numero} · {c.local}{c.categoria ? ` · ${c.categoria}` : ""}<span className="block text-xs font-normal text-carvao-500">{dataBR(c.aberta)} · {TIPO[c.tipo] ?? c.tipo}{c.cega ? " · cega" : ""} · {c.contadas}/{c.itens} contados{c.acuracia !== null ? ` · acurácia ${String(c.acuracia).replace(".", ",")}%` : ""}</span></span>
          <span className="rounded-full bg-carvao-100 px-2.5 py-1 text-[11px] font-bold text-carvao-700">{ST[c.status]}</span>
        </button>
      ))}
    </div>
  );
}
