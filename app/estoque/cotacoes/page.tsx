"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BuscaItem } from "@/components/estoque/BuscaItem";
import { api, dataBR, qtd, reais } from "@/components/estoque/util";
import { Aviso, Selo, Titulo, Vazio } from "@/components/estoque/ui";
import { useNivel } from "@/components/estoque/NivelContext";
import { avisar, confirmarAcao } from "@/lib/dialogo";
import { BotaoExcluir } from "@/components/estoque/Solicitar";

type Resumo = { id: string; numero: number; titulo: string | null; status: string; criadaEm: string; itens: number; ofertas: number; pedidos: number };
type Oferta = { supplierId: string; fornecedor: string; unitPriceCents: number; leadTimeDays: number | null; note: string | null; totalCents: number };
type LinhaCot = { itemId: string; nome: string; unidade: string; quantidade: string; referenciaCents: number | null; ofertas: Oferta[]; melhorSupplierId: string | null; escolhidoSupplierId: string | null; escolhaManual: boolean };
type Cot = { id: string; numero: number; titulo: string | null; status: string; observacao: string | null; pedidos: string[]; linhas: LinhaCot[]; fornecedores: { id: string; name: string }[]; resumo: { totalEscolhidoCents: number; semOferta: number; economiaCents: number | null; tudoNumFornecedor: { supplierId: string; fornecedor: string; totalCents: number }[] } };
const ST: Record<string, string> = { ABERTA: "Em andamento", FECHADA: "Pedidos gerados", CANCELADA: "Cancelada" };
const COR: Record<string, string> = { ABERTA: "bg-amber-100 text-amber-800", FECHADA: "bg-green-100 text-green-800", CANCELADA: "bg-zinc-100 text-zinc-700" };

/** Cotação comparativa: você anota o preço que cada fornecedor passou; o sistema compara, sugere o mais barato e gera um pedido por fornecedor. */
export default function Cotacoes() {
  const { gestor } = useNivel();
  const [lista, setLista] = useState<Resumo[]>([]);
  const [det, setDet] = useState<Cot | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [novo, setNovo] = useState(false);
  const [itens, setItens] = useState<{ itemId: string; nome: string; unidade: string; quantidade: string }[]>([]);
  const [titulo, setTitulo] = useState("");
  const [form, setForm] = useState<Record<string, { supplierId: string; preco: string; prazo: string }>>({});

  const carregar = useCallback(async () => { const r = await api<{ cotacoes: Resumo[] }>("cotacoes"); if (r.ok) setLista(r.data.cotacoes); }, []);
  const abrir = useCallback(async (id: string) => { const r = await api<Cot>(`cotacoes/${id}`); if (r.ok) { setDet(r.data); setForm({}); } else setMsg({ ok: false, t: r.message ?? "" }); }, []);
  useEffect(() => { if (gestor) void carregar(); }, [carregar, gestor]);

  if (!gestor) return <div className="space-y-4"><Titulo>Cotações</Titulo><Aviso>Cotação mostra preços de fornecedores, então só o Gestor e a Administração acessam.</Aviso></div>;

  async function criar(corpo: unknown, metodo?: string) {
    const r = await api<{ id: string }>("cotacoes", { corpo: metodo ? undefined : corpo, method: metodo });
    if (!r.ok) { setMsg({ ok: false, t: r.message ?? "" }); return; }
    setMsg(null); setNovo(false); setItens([]); setTitulo(""); await carregar(); await abrir(r.data.id);
  }
  async function acao(corpo: Record<string, unknown>) {
    if (!det) return false;
    const r = await api<{ pedidos?: number[] }>(`cotacoes/${det.id}`, { corpo });
    if (!r.ok) { void avisar(r.message ?? "", "Não foi possível"); return false; }
    await abrir(det.id); await carregar();
    return r.data;
  }
  async function gerar() {
    if (!det || !(await confirmarAcao("Gerar os pedidos de compra? Vai ser um pedido por fornecedor, como rascunho, com os preços dessa cotação.", { botao: "Gerar pedidos" }))) return;
    const r = await acao({ acao: "gerar-pedidos" });
    if (r && typeof r === "object" && r.pedidos) setMsg({ ok: true, t: `Pedido(s) ${r.pedidos.map((n) => `#${n}`).join(", ")} criado(s) como rascunho em Compras.` });
  }

  if (det) {
    const aberta = det.status === "ABERTA";
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <button className="text-sm font-semibold text-vinho-500" onClick={() => { setDet(null); setMsg(null); void carregar(); }}>← Cotações</button>
          <BotaoExcluir tipo="EXCLUIR_COTACAO" id={det.id} nome={`Cotação #${det.numero}`} aoConcluir={() => { setDet(null); setMsg(null); void carregar(); }} />
        </div>
        <Titulo acao={<Selo cor={COR[det.status]}>{ST[det.status]}</Selo>}>Cotação #{det.numero}{det.titulo ? ` · ${det.titulo}` : ""}</Titulo>
        {msg && <p className={`card text-sm font-semibold ${msg.ok ? "border-green-300 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>{msg.t}</p>}
        {aberta && <p className="text-sm text-[#71717A]">Anote o preço por unidade que cada fornecedor passou. O mais barato fica marcado; você pode escolher outro.</p>}
        <ul className="space-y-3">
          {det.linhas.map((l) => {
            const f = form[l.itemId] ?? { supplierId: "", preco: "", prazo: "" };
            const set = (p: Partial<typeof f>) => setForm({ ...form, [l.itemId]: { ...f, ...p } });
            return (
              <li key={l.itemId} className="card space-y-2 py-3">
                <p className="text-sm font-semibold">{l.nome} <span className="font-normal text-[#71717A]">· comprar {qtd(l.quantidade, l.unidade)}{l.referenciaCents !== null ? ` · último preço ${reais(l.referenciaCents)}/${l.unidade.toLowerCase()}` : ""}</span></p>
                {l.ofertas.length === 0 && <p className="text-xs text-[#71717A]">Nenhum preço anotado ainda.</p>}
                {[...l.ofertas].sort((a, b) => a.unitPriceCents - b.unitPriceCents).map((o) => {
                  const escolhido = o.supplierId === l.escolhidoSupplierId;
                  return (
                    <div key={o.supplierId} className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm ${escolhido ? "border-vinho-500 bg-vinho-50/40" : "border-[#E4E4E7]"}`}>
                      <span className="min-w-0 flex-1"><b>{o.fornecedor}</b>{o.supplierId === l.melhorSupplierId && <span className="ml-2 text-xs font-bold text-green-700">mais barato</span>}{escolhido && l.escolhaManual && <span className="ml-2 text-xs font-bold text-vinho-500">escolha sua</span>}
                        <span className="block text-xs text-[#71717A]">{reais(o.unitPriceCents)}/{l.unidade.toLowerCase()} · total {reais(o.totalCents)}{o.leadTimeDays !== null ? ` · entrega em ${o.leadTimeDays} dia(s)` : ""}</span></span>
                      {aberta && <>
                        {!escolhido && <button className="btn-secondary px-2.5 py-1 text-xs" onClick={() => void acao({ acao: "escolher", itemId: l.itemId, supplierId: o.supplierId })}>Escolher</button>}
                        {escolhido && l.escolhaManual && <button className="btn-secondary px-2.5 py-1 text-xs" onClick={() => void acao({ acao: "escolher", itemId: l.itemId, supplierId: null })}>Voltar ao mais barato</button>}
                        <button className="text-xs font-semibold text-red-700" onClick={() => void acao({ acao: "remover-oferta", itemId: l.itemId, supplierId: o.supplierId })}>Tirar</button>
                      </>}
                    </div>
                  );
                })}
                {aberta && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select className="field-input w-auto flex-1 py-1.5 text-sm" value={f.supplierId} onChange={(e) => set({ supplierId: e.target.value })} aria-label="Fornecedor"><option value="">Fornecedor…</option>{det.fornecedores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                    <input className="field-input w-28 py-1.5 text-sm" inputMode="decimal" placeholder={`R$ por ${l.unidade.toLowerCase()}`} value={f.preco} onChange={(e) => set({ preco: e.target.value })} />
                    <input className="field-input w-24 py-1.5 text-sm" inputMode="numeric" placeholder="Prazo (dias)" value={f.prazo} onChange={(e) => set({ prazo: e.target.value })} />
                    <button className="btn-primary px-3 py-1.5 text-xs" disabled={!f.supplierId || !f.preco.trim()} onClick={async () => { const ok = await acao({ acao: "oferta", itemId: l.itemId, supplierId: f.supplierId, preco: f.preco, leadTimeDays: f.prazo.trim() ? Number(f.prazo) : null }); if (ok) setForm((x) => ({ ...x, [l.itemId]: { supplierId: f.supplierId, preco: "", prazo: "" } })); }}>Anotar preço</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <div className="card space-y-1 text-sm">
          <p>Total da escolha atual: <b>{reais(det.resumo.totalEscolhidoCents)}</b>{det.resumo.semOferta > 0 ? ` (faltam preços de ${det.resumo.semOferta} item(ns))` : ""}</p>
          {det.resumo.economiaCents !== null && <p className={det.resumo.economiaCents >= 0 ? "text-green-700" : "text-red-700"}>{det.resumo.economiaCents >= 0 ? "Economia" : "A mais"} em relação ao último preço pago: <b>{reais(Math.abs(det.resumo.economiaCents))}</b></p>}
          {det.resumo.tudoNumFornecedor.length > 0 && <p className="text-[#71717A]">Comprando tudo de um só: {det.resumo.tudoNumFornecedor.map((x) => `${x.fornecedor} ${reais(x.totalCents)}`).join(" · ")}</p>}
          {det.status === "FECHADA" && <p className="text-[#71717A]">Os pedidos gerados estão em <Link className="font-semibold text-vinho-500 underline" href="/estoque/compras">Compras</Link>.</p>}
        </div>
        {aberta && (
          <div className="sticky bottom-3 grid grid-cols-2 gap-2 rounded-2xl bg-white p-2 shadow-lg">
            <button className="btn-primary text-sm" disabled={det.resumo.semOferta > 0} onClick={() => void gerar()}>Gerar pedidos</button>
            <button className="btn-secondary text-sm text-red-700" onClick={async () => { if (await confirmarAcao("Cancelar essa cotação? Nenhum pedido será gerado.", { perigo: true, botao: "Cancelar cotação" })) { await acao({ acao: "cancelar" }); } }}>Cancelar</button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Titulo acao={<button className="btn-primary px-4 py-2 text-sm" onClick={() => setNovo((v) => !v)}>{novo ? "Fechar" : "+ Nova cotação"}</button>}>Cotações</Titulo>
      <p className="text-sm text-[#71717A]">Compare os preços dos fornecedores antes de comprar. Você digita o que cada um passou (telefone, WhatsApp, site); o sistema não consulta preços sozinho.</p>
      {msg && <p className={`card text-sm font-semibold ${msg.ok ? "text-green-800" : "text-red-800"}`}>{msg.t}</p>}
      {novo && (
        <div className="card space-y-3">
          <button className="btn-secondary w-full" onClick={() => void criar(null, "PUT")}>Usar os itens abaixo do mínimo</button>
          <p className="text-center text-xs text-[#71717A]">ou escolha os itens</p>
          <input className="field-input" placeholder="Nome da cotação (opcional)" value={titulo} onChange={(e) => setTitulo(e.target.value)} />
          <BuscaItem compacta placeholder="Buscar item para cotar" onEscolher={(i) => setItens((l) => (l.some((x) => x.itemId === i.id) ? l : [...l, { itemId: i.id, nome: i.name, unidade: i.unit, quantidade: "" }]))} />
          {itens.map((i) => (
            <div key={i.itemId} className="flex items-center gap-2">
              <span className="flex-1 truncate text-sm font-semibold">{i.nome}</span>
              <input className="field-input w-28" inputMode="decimal" placeholder={`Quantos ${i.unidade.toLowerCase()}`} value={i.quantidade} onChange={(e) => setItens((l) => l.map((x) => (x.itemId === i.itemId ? { ...x, quantidade: e.target.value } : x)))} />
              <button className="text-xs font-semibold text-red-700" onClick={() => setItens((l) => l.filter((x) => x.itemId !== i.itemId))}>Tirar</button>
            </div>
          ))}
          <button className="btn-primary" disabled={!itens.length || itens.some((i) => !i.quantidade.trim())} onClick={() => void criar({ title: titulo || null, itens: itens.map((i) => ({ itemId: i.itemId, quantity: i.quantidade })) })}>Abrir cotação</button>
        </div>
      )}
      {lista.length === 0 ? <Vazio>Nenhuma cotação ainda.</Vazio> : lista.map((c) => (
        <button key={c.id} onClick={() => void abrir(c.id)} className="card flex w-full items-center justify-between gap-3 text-left hover:border-vinho-500">
          <span className="text-sm font-semibold">#{c.numero}{c.titulo ? ` · ${c.titulo}` : ""}<span className="block text-xs font-normal text-[#71717A]">{dataBR(c.criadaEm)} · {c.itens} itens · {c.ofertas} preços anotados{c.pedidos ? ` · ${c.pedidos} pedido(s) gerado(s)` : ""}</span></span>
          <Selo cor={COR[c.status]}>{ST[c.status]}</Selo>
        </button>
      ))}
    </div>
  );
}
