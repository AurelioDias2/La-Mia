"use client";

import { useCallback, useEffect, useState } from "react";
import { BuscaItem } from "@/components/estoque/BuscaItem";
import { api, dataBR, novaChave, qtd, reais, UNIDADES } from "@/components/estoque/util";
import { useNivel } from "@/components/estoque/NivelContext";
import { avisar, confirmarAcao } from "@/lib/dialogo";
import { BotaoExcluir } from "@/components/estoque/Solicitar";

type Alerta = { itemId: string; nome: string; unidade: string; fisico: string; reservado: string; disponivel: string; minimo: string; zerado: boolean; lotesPossiveis: number | null; fornecedor: string | null; pedidoAberto: { numero: number; fornecedor: string; pendente: string; previsto: string | null; atrasado: boolean }[]; previsao: string; pontoReposicao: string | null; dadosInsuficientes: boolean };
type Sug = { supplierId: string | null; fornecedor: string; texto: string; itens: { itemId: string; nome: string; unidade: string; quantidade: string; embalagem: string | null; pacotes: string | null; packagingId: string | null; custoUnitCents: number | null; atrasado: boolean }[] };
type Pedido = { id: string; numero: number; status: string; fornecedor: string; previsto: string | null; atrasado: boolean; totalCents: number | null; linhas: { id: string; itemId: string; nome: string; unidade: string; pedido: string; recebido: string; pendente: string; embalagem: string | null; pacotes: string | null }[] };
type Forn = { id: string; name: string; leadTimeDays: number; active: boolean };
const ST: Record<string, [string, string]> = { RASCUNHO: ["Rascunho", "bg-carvao-100 text-carvao-700"], PEDIDO: ["Pedido feito", "bg-blue-100 text-blue-800"], PARCIAL: ["Recebido em parte", "bg-amber-100 text-amber-800"], RECEBIDO: ["Recebido", "bg-green-100 text-green-800"], CANCELADO: ["Cancelado", "bg-carvao-100 text-carvao-500"] };

export default function Compras() {
  const { gestor } = useNivel();
  const [aba, setAba] = useState<"fila" | "pedidos" | "fornecedores">(gestor ? "fila" : "pedidos");
  const [alertas, setAlertas] = useState<Alerta[]>([]);
  const [sug, setSug] = useState<Sug[]>([]);
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [receber, setReceber] = useState<Pedido | null>(null);
  const [texto, setTexto] = useState<{ titulo: string; t: string } | null>(null);

  const carregar = useCallback(async () => {
    const r = await api<{ pedidos: Pedido[]; alertas: Alerta[]; sugestoes: Sug[] }>("compras");
    if (r.ok) { setPedidos(r.data.pedidos); setAlertas(r.data.alertas); setSug(r.data.sugestoes); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  async function copiar(t: string) { try { await navigator.clipboard.writeText(t); setMsg({ ok: true, t: "Copiado! É só colar no WhatsApp ou e-mail." }); } catch { setMsg({ ok: false, t: "Não consegui copiar sozinho: selecione o texto e copie." }); } }
  async function criarDe(g: Sug) {
    if (!g.supplierId) { setMsg({ ok: false, t: "Defina o fornecedor desses itens (na ficha do item) para criar o pedido." }); return; }
    const r = await api<{ numero: number }>("compras", { corpo: { supplierId: g.supplierId, linhas: g.itens.map((i) => ({ itemId: i.itemId, quantity: i.pacotes ? null : i.quantidade, pacotes: i.pacotes, packagingId: i.packagingId })) } });
    if (!r.ok) setMsg({ ok: false, t: r.message ?? "" }); else { setMsg({ ok: true, t: `Pedido #${r.data.numero} criado como rascunho. Revise e envie na aba Pedidos.` }); setAba("pedidos"); await carregar(); }
  }
  async function acao(p: Pedido, a: "enviar" | "cancelar") {
    if (a === "cancelar" && !(await confirmarAcao(`Cancelar o pedido #${p.numero}?`, { perigo: true, botao: "Cancelar pedido" }))) return;
    const r = await api<{ texto?: string }>(`compras/${p.id}`, { corpo: { acao: a } });
    if (!r.ok) { void avisar(r.message ?? ""); return; }
    if (a === "enviar" && r.data.texto) setTexto({ titulo: `Pedido #${p.numero} — ${p.fornecedor}`, t: r.data.texto });
    setMsg({ ok: true, t: a === "enviar" ? "Pedido marcado como feito. Copie o texto e mande ao fornecedor." : "Pedido cancelado." });
    await carregar();
  }

  const abas: ["fila" | "pedidos" | "fornecedores", string][] = [...(gestor ? [["fila", "Reposição"] as ["fila", string]] : []), ["pedidos", "Pedidos"], ...(gestor ? [["fornecedores", "Fornecedores"] as ["fornecedores", string]] : [])];
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold text-vinho-500">Compras</h1>
      <div className="flex gap-2">{abas.map(([k, t]) => <button key={k} onClick={() => { setAba(k); setMsg(null); }} className={`rounded-full border px-4 py-2 text-sm font-semibold ${aba === k ? "border-vinho-500 bg-vinho-500 text-white" : "border-carvao-100 bg-white text-carvao-700"}`}>{t}</button>)}</div>
      {msg && <p className={`card text-sm font-semibold ${msg.ok ? "border-green-300 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>{msg.t}</p>}

      {aba === "fila" && (
        <div className="space-y-4">
          <section className="space-y-2">
            <h2 className="field-label">Itens no mínimo ou abaixo (zerados primeiro)</h2>
            {alertas.length === 0 && <p className="card text-sm text-carvao-500">Nenhum item abaixo do mínimo. 👍</p>}
            {alertas.map((a) => (
              <div key={a.itemId} className="card space-y-1">
                <p className="flex items-start justify-between gap-3 text-sm font-semibold"><span>{a.nome}</span><span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold ${a.zerado ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}>{a.zerado ? "ZERADO" : "BAIXO"}</span></p>
                <p className="text-xs text-carvao-700">Físico {qtd(a.fisico, a.unidade)} · reservado {qtd(a.reservado, a.unidade)} · <b>disponível {qtd(a.disponivel, a.unidade)}</b> · mínimo {qtd(a.minimo, a.unidade)}{a.lotesPossiveis !== null && ` · dá p/ ${a.lotesPossiveis} receita(s)`}</p>
                <p className="text-xs text-carvao-500">{a.fornecedor ? `Fornecedor: ${a.fornecedor}` : "Sem fornecedor definido"} · previsão com o que já foi pedido: {qtd(a.previsao, a.unidade)}{a.pontoReposicao && ` · ponto de reposição sugerido: ${qtd(a.pontoReposicao, a.unidade)}${a.dadosInsuficientes ? " (poucos dados, só uma estimativa)" : ""}`}{!a.pontoReposicao && a.dadosInsuficientes && " · poucos dados de consumo para sugerir um ponto de reposição"}</p>
                {a.pedidoAberto.map((p) => <p key={p.numero} className={`text-xs font-semibold ${p.atrasado ? "text-red-700" : "text-blue-700"}`}>Pedido #{p.numero} ({p.fornecedor}): {qtd(p.pendente, a.unidade)} a chegar{p.previsto ? ` até ${dataBR(p.previsto)}` : ""}{p.atrasado ? " — ATRASADO (não entra na previsão)" : ""}</p>)}
              </div>
            ))}
          </section>
          <section className="space-y-2">
            <h2 className="field-label">Compra sugerida (você revisa antes de pedir)</h2>
            {sug.length === 0 && <p className="card text-sm text-carvao-500">Nada para comprar agora.</p>}
            {sug.map((g) => (
              <div key={g.supplierId ?? "sem"} className="card space-y-2">
                <p className="text-sm font-semibold">{g.fornecedor}</p>
                <ul className="text-sm">{g.itens.map((i) => <li key={i.itemId}>• {i.pacotes && i.embalagem ? `${qtd(i.pacotes)} × ${i.embalagem} — ` : ""}{i.nome} <span className="text-carvao-500">({qtd(i.quantidade, i.unidade)})</span>{i.custoUnitCents !== null && <span className="text-carvao-500"> · {reais(i.custoUnitCents)}/{UNIDADES[i.unidade]}</span>}</li>)}</ul>
                <div className="grid grid-cols-2 gap-2"><button className="btn-secondary text-sm" onClick={() => setTexto({ titulo: `Lista para ${g.fornecedor}`, t: g.texto })}>Texto para enviar</button><button className="btn-primary text-sm" onClick={() => void criarDe(g)}>Criar pedido</button></div>
              </div>
            ))}
          </section>
        </div>
      )}

      {aba === "pedidos" && (
        <div className="space-y-3">
          {gestor && <NovoPedido onCriado={async (t) => { setMsg({ ok: true, t }); await carregar(); }} />}
          {pedidos.length === 0 && <p className="card text-sm text-carvao-500">Nenhum pedido ainda.</p>}
          {pedidos.map((p) => {
            const [rot, cor] = ST[p.status] ?? [p.status, ""];
            return (
              <div key={p.id} className="card space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-semibold">#{p.numero} · {p.fornecedor}<span className="block text-xs font-normal text-carvao-500">{p.previsto ? `Previsto: ${dataBR(p.previsto)}` : ""}{p.atrasado && <b className="text-red-700"> · ATRASADO</b>}{p.totalCents !== null && ` · total ${reais(p.totalCents)}`}</span></p>
                  <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold ${cor}`}>{rot}</span>
                </div>
                <ul className="text-sm">{p.linhas.map((l) => <li key={l.id}>• {l.nome}: pedido {qtd(l.pedido, l.unidade)}{l.pacotes && l.embalagem ? ` (${qtd(l.pacotes)} × ${l.embalagem})` : ""} · recebido {qtd(l.recebido, l.unidade)}{Number(l.pendente) > 0 && p.status !== "CANCELADO" && p.status !== "RASCUNHO" ? <b className="text-amber-700"> · falta {qtd(l.pendente, l.unidade)}</b> : ""}</li>)}</ul>
                <div className="flex flex-wrap gap-2">
                  {gestor && p.status === "RASCUNHO" && <button className="btn-primary text-sm" onClick={() => void acao(p, "enviar")}>Marcar como pedido feito</button>}
                  {["PEDIDO", "PARCIAL"].includes(p.status) && <button className="btn-primary text-sm" onClick={() => setReceber(p)}>Receber mercadoria</button>}
                  {gestor && ["RASCUNHO", "PEDIDO"].includes(p.status) && <button className="btn-secondary text-sm text-red-700" onClick={() => void acao(p, "cancelar")}>Cancelar</button>}
                  {["RASCUNHO", "CANCELADO"].includes(p.status) && <BotaoExcluir tipo="EXCLUIR_PEDIDO" id={p.id} nome={`Pedido #${p.numero} (${p.fornecedor})`} aoConcluir={() => void carregar()} className="px-1 text-xs font-semibold text-red-700 underline" />}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {aba === "fornecedores" && gestor && <Fornecedores />}
      {receber && <Receber p={receber} onFechar={() => setReceber(null)} onOk={async (t) => { setReceber(null); setMsg({ ok: true, t }); await carregar(); }} />}
      {texto && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-3 sm:items-center">
          <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-4">
            <h3 className="font-display text-lg font-semibold text-vinho-500">{texto.titulo}</h3>
            <textarea readOnly rows={9} className="field-input font-mono text-xs" value={texto.t} onFocus={(e) => e.currentTarget.select()} />
            <div className="grid grid-cols-3 gap-2"><button className="btn-primary text-sm" onClick={() => void copiar(texto.t)}>Copiar</button><button className="btn-secondary text-sm" onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(texto.t)}`, "_blank", "noopener")}>WhatsApp</button><button className="btn-secondary text-sm" onClick={() => setTexto(null)}>Fechar</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

function NovoPedido({ onCriado }: { onCriado: (t: string) => Promise<void> }) {
  const [aberto, setAberto] = useState(false);
  const [forn, setForn] = useState<Forn[]>([]);
  const [sid, setSid] = useState("");
  const [linhas, setLinhas] = useState<{ itemId: string; nome: string; unidade: string; qtd: string }[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { if (aberto) void api<{ fornecedores: Forn[] }>("fornecedores").then((r) => r.ok && setForn(r.data.fornecedores.filter((f) => f.active))); }, [aberto]);
  if (!aberto) return <button className="btn-secondary text-sm" onClick={() => setAberto(true)}>+ Novo pedido manual</button>;
  async function criar() {
    const r = await api<{ numero: number }>("compras", { corpo: { supplierId: sid, linhas: linhas.map((l) => ({ itemId: l.itemId, quantity: l.qtd })) } });
    if (!r.ok) { setMsg(r.message); return; }
    setAberto(false); setLinhas([]); await onCriado(`Pedido #${r.data.numero} criado como rascunho.`);
  }
  return (
    <div className="card space-y-3">
      <select className="field-input" value={sid} onChange={(e) => setSid(e.target.value)}><option value="">Fornecedor…</option>{forn.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
      {linhas.map((l, i) => <div key={l.itemId} className="grid grid-cols-[1fr_6rem_auto] items-center gap-2"><span className="truncate text-sm font-semibold">{l.nome}</span><input className="field-input" inputMode="decimal" placeholder={UNIDADES[l.unidade]} value={l.qtd} onChange={(e) => setLinhas(linhas.map((x, j) => (j === i ? { ...x, qtd: e.target.value } : x)))} /><button className="px-2 font-semibold text-red-700" onClick={() => setLinhas(linhas.filter((_, j) => j !== i))}>✕</button></div>)}
      <BuscaItem onEscolher={(i) => !linhas.some((l) => l.itemId === i.id) && setLinhas([...linhas, { itemId: i.id, nome: i.name, unidade: i.unit, qtd: "" }])} placeholder="Adicionar item ao pedido" />
      {msg && <p className="text-sm text-red-700">{msg}</p>}
      <div className="grid grid-cols-2 gap-2"><button className="btn-secondary" onClick={() => setAberto(false)}>Fechar</button><button className="btn-primary" disabled={!sid || linhas.length === 0} onClick={() => void criar()}>Criar rascunho</button></div>
    </div>
  );
}

function Receber({ p, onFechar, onOk }: { p: Pedido; onFechar: () => void; onOk: (t: string) => void }) {
  const { gestor } = useNivel();
  const [chave] = useState(novaChave());
  const [v, setV] = useState<Record<string, { q: string; lote: string; val: string; custo: string }>>(Object.fromEntries(p.linhas.map((l) => [l.id, { q: "", lote: "", val: "", custo: "" }])));
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function confirmar() {
    setOcupado(true); setErro(null);
    const linhas = p.linhas.filter((l) => v[l.id].q.trim()).map((l) => ({ lineId: l.id, quantity: v[l.id].q, lotCode: v[l.id].lote || null, expiresAt: v[l.id].val || null, ...(gestor && v[l.id].custo ? { costCents: v[l.id].custo } : {}) }));
    if (linhas.length === 0) { setOcupado(false); setErro("Digite a quantidade recebida de pelo menos um item."); return; }
    const r = await api<{ status: string }>(`compras/${p.id}`, { corpo: { acao: "receber", chave, linhas } });
    setOcupado(false);
    if (!r.ok) { setErro(r.message); return; }
    onOk(r.data.status === "RECEBIDO" ? `Pedido #${p.numero} recebido por completo. Saldo atualizado.` : `Recebimento parcial do pedido #${p.numero}. Saldo atualizado; o resto continua pendente.`);
  }
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-3 sm:items-center">
      <div className="max-h-[92vh] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl bg-white p-4">
        <h3 className="font-display text-xl font-semibold text-vinho-500">Receber pedido #{p.numero}</h3>
        <p className="text-xs text-carvao-500">Digite o que chegou agora (pode ser só uma parte). O saldo só sobe quando você confirma aqui.</p>
        {p.linhas.map((l) => (
          <div key={l.id} className="space-y-2 rounded-xl border border-carvao-100 p-3">
            <p className="text-sm font-semibold">{l.nome} <span className="text-xs font-normal text-carvao-500">falta {qtd(l.pendente, l.unidade)}</span></p>
            <input className="field-input text-lg" inputMode="decimal" placeholder={`Chegou quanto? (${UNIDADES[l.unidade]})`} value={v[l.id].q} onChange={(e) => setV({ ...v, [l.id]: { ...v[l.id], q: e.target.value } })} />
            <div className="grid grid-cols-2 gap-2">
              <input className="field-input" placeholder="Lote" value={v[l.id].lote} onChange={(e) => setV({ ...v, [l.id]: { ...v[l.id], lote: e.target.value } })} />
              <input type="date" className="field-input" title="Validade" value={v[l.id].val} onChange={(e) => setV({ ...v, [l.id]: { ...v[l.id], val: e.target.value } })} />
              {gestor && <input className="field-input col-span-2" inputMode="decimal" placeholder="Custo unitário (R$)" value={v[l.id].custo} onChange={(e) => setV({ ...v, [l.id]: { ...v[l.id], custo: e.target.value } })} />}
            </div>
          </div>
        ))}
        {erro && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{erro}</p>}
        <div className="grid grid-cols-2 gap-2"><button className="btn-secondary" onClick={onFechar}>Voltar</button><button className="btn-primary" disabled={ocupado} onClick={() => void confirmar()}>{ocupado ? "Salvando…" : "Confirmar recebimento"}</button></div>
      </div>
    </div>
  );
}

function Fornecedores() {
  const [lista, setLista] = useState<{ id: string; name: string; contact: string | null; phone: string | null; email: string | null; notes: string | null; leadTimeDays: number; active: boolean; itens: { itemId: string; nome: string; preferido: boolean; precoCents: number | null }[] }[]>([]);
  const [f, setF] = useState({ id: "", name: "", contact: "", phone: "", email: "", leadTimeDays: "3" });
  const [msg, setMsg] = useState<string | null>(null);
  const carregar = useCallback(async () => { const r = await api<{ fornecedores: typeof lista }>("fornecedores"); if (r.ok) setLista(r.data.fornecedores); }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  async function salvar() {
    const r = await api("fornecedores", { corpo: { id: f.id || null, name: f.name, contact: f.contact || null, phone: f.phone || null, email: f.email || null, leadTimeDays: Number(f.leadTimeDays) || 0 } });
    if (!r.ok) { setMsg(r.message); return; }
    setMsg(null); setF({ id: "", name: "", contact: "", phone: "", email: "", leadTimeDays: "3" }); await carregar();
  }
  async function alternar(s: (typeof lista)[number]) {
    const r = await api("fornecedores", { corpo: { id: s.id, name: s.name, contact: s.contact, phone: s.phone, email: s.email, notes: s.notes, leadTimeDays: s.leadTimeDays, active: !s.active } });
    if (!r.ok) void avisar(r.message ?? ""); else await carregar();
  }
  return (
    <div className="space-y-3">
      <div className="card space-y-2">
        <p className="field-label">{f.id ? "Editar fornecedor" : "Novo fornecedor"}</p>
        <input className="field-input" placeholder="Nome" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <div className="grid grid-cols-2 gap-2"><input className="field-input" placeholder="Contato" value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} /><input className="field-input" placeholder="WhatsApp / telefone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /><input className="field-input" placeholder="E-mail" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /><input className="field-input" inputMode="numeric" placeholder="Prazo de entrega (dias)" value={f.leadTimeDays} onChange={(e) => setF({ ...f, leadTimeDays: e.target.value })} /></div>
        {msg && <p className="text-sm text-red-700">{msg}</p>}
        <button className="btn-primary" disabled={!f.name.trim()} onClick={() => void salvar()}>Salvar fornecedor</button>
      </div>
      {lista.map((s) => (
        <div key={s.id} className="card space-y-1 text-sm">
          <p className="flex justify-between gap-3 font-semibold"><span>{s.name}{!s.active && " (inativo)"}</span><span className="flex items-center gap-3"><button className="text-xs font-semibold text-vinho-500" onClick={() => setF({ id: s.id, name: s.name, contact: s.contact ?? "", phone: s.phone ?? "", email: s.email ?? "", leadTimeDays: String(s.leadTimeDays) })}>editar</button><button className="text-xs font-semibold text-vinho-500" onClick={() => void alternar(s)}>{s.active ? "desativar" : "ativar"}</button><BotaoExcluir tipo="EXCLUIR_FORNECEDOR" id={s.id} nome={s.name} aoConcluir={() => void carregar()} /></span></p>
          <p className="text-xs text-carvao-500">{[s.contact, s.phone, s.email].filter(Boolean).join(" · ") || "Sem contato"} · prazo {s.leadTimeDays} dia(s)</p>
          {s.itens.length > 0 && <p className="text-xs text-carvao-700">Fornece: {s.itens.map((i) => `${i.preferido ? "★ " : ""}${i.nome}`).join(", ")}</p>}
        </div>
      ))}
    </div>
  );
}
