"use client";

import { useCallback, useEffect, useState } from "react";
import { BuscaItem, type ItemBusca } from "@/components/estoque/BuscaItem";
import { api, dataBR, hojeISO, novaChave, qtd, reais, UNIDADES } from "@/components/estoque/util";
import { useNivel } from "@/components/estoque/NivelContext";
import { avisar, confirmarAcao, pedirTexto } from "@/lib/dialogo";
import { BotaoExcluir } from "@/components/estoque/Solicitar";

type Receita = { id: string; nome: string; ativa: boolean; versao: number; produtoId: string; produto: string; unidade: string; rendimento: string; custoPorReceitaCents: number | null; custoPorUnidadeCents: number | null; linhas: { itemId: string; nome: string; unidade: string; quantity: string; controlado: boolean }[] };
type Ordem = { id: string; numero: number; status: string; receita: string; versaoReceita: number; produto: string; unidade: string; lotes: number; previsto: string; real: string | null; perda: string | null; motivoDiferenca: string | null; dia: string; local: string; faltas: { nome?: string; falta?: string; unidade?: string; texto?: string }[] | null; custoEstimadoCents: number | null; linhas: { itemId: string; nome: string; unidade: string; previsto: string; real: string | null }[] };
type Sim = { receita: { nome: string; versao: number; produto: string; unidade: string }; lotes: number; rendimentoPrevisto: string; completo: boolean; lotesPossiveis: number; linhas: { itemId: string; nome: string; unidade: string; controlado: boolean; necessario: string; utilizavel: string; reservadoPorOutros: string; disponivel: string; falta: string }[] };
const STATUS: Record<string, [string, string]> = { PLANEJADA: ["Planejada", "bg-carvao-100 text-carvao-700"], APROVADA: ["Aprovada · insumos reservados", "bg-blue-100 text-blue-800"], PENDENTE_FALTA: ["Pendente: falta insumo", "bg-red-100 text-red-800"], CONCLUIDA: ["Concluída", "bg-green-100 text-green-800"], CANCELADA: ["Cancelada", "bg-carvao-100 text-carvao-500"], ESTORNADA: ["Estornada", "bg-amber-100 text-amber-800"] };

export default function Producao() {
  const { gestor, producao } = useNivel();
  const [aba, setAba] = useState<"ordens" | "nova" | "receitas">("ordens");
  const [receitas, setReceitas] = useState<Receita[]>([]);
  const [ordens, setOrdens] = useState<Ordem[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);

  const carregar = useCallback(async () => {
    const [a, b] = await Promise.all([api<{ receitas: Receita[] }>("receitas"), api<{ ordens: Ordem[] }>("producao")]);
    if (a.ok) setReceitas(a.data.receitas);
    if (b.ok) setOrdens(b.data.ordens);
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  const abas: ["ordens" | "nova" | "receitas", string][] = [["ordens", "Ordens"], ...(producao ? [["nova", "Nova produção"] as ["nova", string]] : []), ["receitas", "Receitas"]];
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold text-vinho-500">Produção</h1>
      <div className="flex gap-2">{abas.map(([k, t]) => <button key={k} onClick={() => { setAba(k); setMsg(null); }} className={`rounded-full border px-4 py-2 text-sm font-semibold ${aba === k ? "border-vinho-500 bg-vinho-500 text-white" : "border-carvao-100 bg-white text-carvao-700"}`}>{t}</button>)}</div>
      {msg && <p className={`card text-sm font-semibold ${msg.ok ? "border-green-300 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>{msg.t}</p>}
      {aba === "ordens" && <Ordens ordens={ordens} recarregar={carregar} setMsg={setMsg} />}
      {aba === "nova" && <Nova receitas={receitas.filter((r) => r.ativa)} onCriada={() => { setAba("ordens"); void carregar(); }} setMsg={setMsg} />}
      {aba === "receitas" && <Receitas receitas={receitas} gestor={gestor} recarregar={carregar} setMsg={setMsg} />}
    </div>
  );
}

type SetMsg = (m: { ok: boolean; t: string } | null) => void;

function Nova({ receitas, onCriada, setMsg }: { receitas: Receita[]; onCriada: () => void; setMsg: SetMsg }) {
  const [rid, setRid] = useState("");
  const [lotes, setLotes] = useState(1);
  const [dia, setDia] = useState(hojeISO());
  const [sim, setSim] = useState<Sim | null>(null);
  const [chave] = useState(novaChave());
  const [aprovar, setAprovar] = useState(true);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    setSim(null);
    if (!rid) return;
    const id = setTimeout(async () => { const r = await api<Sim>("producao/simular", { corpo: { recipeId: rid, batches: lotes } }); if (r.ok) setSim(r.data); else setMsg({ ok: false, t: r.message ?? "" }); }, 250);
    return () => clearTimeout(id);
  }, [rid, lotes, setMsg]);

  async function criar() {
    setOcupado(true); setMsg(null);
    const r = await api<{ id: string; numero: number }>("producao", { corpo: { chave, recipeId: rid, batches: lotes, plannedFor: dia } });
    if (!r.ok) { setOcupado(false); setMsg({ ok: false, t: r.message ?? "" }); return; }
    let texto = `Ordem #${r.data.numero} criada.`;
    if (aprovar) {
      const a = await api<{ status: string; faltas: { nome: string; falta: string; unidade: string }[] }>(`producao/${r.data.id}`, { corpo: { acao: "aprovar" } });
      if (a.ok && a.data.status === "APROVADA") texto += " Insumos reservados.";
      else if (a.ok) texto += ` FICOU PENDENTE: falta ${a.data.faltas.map((f) => `${f.nome} (${qtd(f.falta, f.unidade)})`).join(", ")}. O estoque não foi mexido.`;
      else texto += ` (${a.message})`;
    }
    setOcupado(false); setMsg({ ok: true, t: texto }); onCriada();
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <label className="block"><span className="field-label">Receita</span>
          <select className="field-input" value={rid} onChange={(e) => setRid(e.target.value)}><option value="">Escolha…</option>{receitas.map((r) => <option key={r.id} value={r.id}>{r.nome} (rende {qtd(r.rendimento, r.unidade)} por receita)</option>)}</select></label>
        <div className="grid grid-cols-2 gap-3">
          <div><span className="field-label">Quantas receitas (lotes)</span>
            <div className="flex items-center gap-2"><button type="button" className="btn-secondary h-11 w-11 text-xl" onClick={() => setLotes(Math.max(1, lotes - 1))}>−</button><input className="field-input text-center text-lg" inputMode="numeric" value={lotes} onChange={(e) => setLotes(Math.max(1, Number.parseInt(e.target.value, 10) || 1))} /><button type="button" className="btn-secondary h-11 w-11 text-xl" onClick={() => setLotes(lotes + 1)}>+</button></div></div>
          <label className="block"><span className="field-label">Para o dia</span><input type="date" className="field-input" value={dia} onChange={(e) => setDia(e.target.value)} /></label>
        </div>
      </div>
      {sim && (
        <div className="card space-y-3">
          <p className="text-sm">Vai render <b>{qtd(sim.rendimentoPrevisto, sim.receita.unidade)}</b> de {sim.receita.produto} (receita v{sim.receita.versao}). Dá para fazer <b>{sim.lotesPossiveis}</b> receita(s) completa(s) com o estoque disponível.</p>
          <div className="overflow-x-auto"><table className="w-full min-w-max text-left text-sm">
            <thead><tr className="border-b border-carvao-100 text-xs text-carvao-500"><th className="py-1 pr-3">Insumo</th><th className="pr-3">Precisa</th><th className="pr-3">Disponível</th><th>Falta</th></tr></thead>
            <tbody>{sim.linhas.map((l) => (
              <tr key={l.itemId} className="border-b border-carvao-100/60"><td className="py-1.5 pr-3 font-semibold">{l.nome}</td><td className="pr-3">{qtd(l.necessario, l.unidade)}</td><td className="pr-3">{l.controlado ? qtd(l.disponivel, l.unidade) : "não controla"}</td><td className={Number(l.falta) > 0 ? "font-bold text-red-700" : "text-green-700"}>{Number(l.falta) > 0 ? qtd(l.falta, l.unidade) : "ok"}</td></tr>
            ))}</tbody></table></div>
          {!sim.completo && <p className="text-sm font-semibold text-red-700">Falta insumo. Se criar assim, a ordem fica pendente (nada é reservado nem baixado).</p>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={aprovar} onChange={(e) => setAprovar(e.target.checked)} /> Aprovar já (reservar os insumos)</label>
          <button disabled={ocupado} onClick={() => void criar()} className="btn-primary w-full py-3 text-base">{ocupado ? "Criando…" : "Criar ordem de produção"}</button>
        </div>
      )}
    </div>
  );
}

function Ordens({ ordens, recarregar, setMsg }: { ordens: Ordem[]; recarregar: () => Promise<void>; setMsg: SetMsg }) {
  const { gestor, producao } = useNivel();
  const [concluindo, setConcluindo] = useState<Ordem | null>(null);
  const [rastro, setRastro] = useState<{ id: string; linhas: { item: string; unidade: string; tipo: string; quantity: string; lote: string | null; validade: string | null }[] } | null>(null);

  async function acao(o: Ordem, a: "aprovar" | "cancelar") {
    setMsg(null);
    if (a === "cancelar" && !(await confirmarAcao(`Cancelar a ordem #${o.numero}? Os insumos reservados voltam a ficar disponíveis.`, { perigo: true, botao: "Cancelar ordem" }))) return;
    const r = await api<{ status?: string; faltas?: { nome: string; falta: string; unidade: string }[] }>(`producao/${o.id}`, { corpo: { acao: a } });
    if (!r.ok) setMsg({ ok: false, t: r.message ?? "" });
    else if (r.data?.status === "PENDENTE_FALTA") setMsg({ ok: false, t: `Continua pendente: falta ${r.data.faltas!.map((f) => `${f.nome} (${qtd(f.falta, f.unidade)})`).join(", ")}.` });
    else setMsg({ ok: true, t: a === "aprovar" ? "Aprovada: insumos reservados." : "Ordem cancelada." });
    await recarregar();
  }
  async function estornar(o: Ordem) {
    const motivo = await pedirTexto(`Estornar a produção #${o.numero}? Os insumos voltam e o produto final sai do estoque (os lançamentos originais ficam no histórico). Explique o motivo:`, { titulo: "Estornar produção", botao: "Estornar", perigo: true });
    if (!motivo) return;
    const r = await api(`producao/${o.id}`, { corpo: { acao: "estornar", motivo } });
    if (!r.ok) void avisar(r.message ?? "", "Não foi possível estornar"); else { setMsg({ ok: true, t: "Produção estornada." }); await recarregar(); }
  }
  async function verRastro(o: Ordem) {
    const r = await api<{ rastreio: NonNullable<typeof rastro>["linhas"] }>(`producao/${o.id}`);
    if (r.ok) setRastro({ id: o.id, linhas: r.data.rastreio });
  }

  return (
    <div className="space-y-3">
      {ordens.length === 0 && <p className="card text-sm text-carvao-500">Nenhuma ordem de produção ainda.</p>}
      {ordens.map((o) => {
        const [rot, cor] = STATUS[o.status] ?? [o.status, ""];
        const aberta = ["PLANEJADA", "APROVADA", "PENDENTE_FALTA"].includes(o.status);
        return (
          <div key={o.id} className="card space-y-2">
            <div className="flex items-start justify-between gap-3">
              <p className="text-sm font-semibold">#{o.numero} · {o.produto}<span className="block text-xs font-normal text-carvao-500">{o.lotes} receita(s) · {dataBR(o.dia)} · {o.local} · receita v{o.versaoReceita}</span></p>
              <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold ${cor}`}>{rot}</span>
            </div>
            <p className="text-sm">Previsto: <b>{qtd(o.previsto, o.unidade)}</b>{o.real !== null && <> · Real: <b>{qtd(o.real, o.unidade)}</b> · Perda: {qtd(o.perda, o.unidade)}</>}{o.custoEstimadoCents !== null && <> · Custo estimado {reais(o.custoEstimadoCents)}</>}</p>
            {o.motivoDiferenca && <p className="text-xs text-carvao-500">Diferença: {o.motivoDiferenca}</p>}
            {o.status === "PENDENTE_FALTA" && o.faltas && <p className="rounded-lg bg-red-50 p-2 text-xs text-red-800">Falta: {o.faltas.map((f) => (f.nome ? `${f.nome} ${qtd(f.falta, f.unidade)}` : f.texto)).join(" · ")}</p>}
            <div className="flex flex-wrap gap-2">
              {producao && aberta && o.status !== "APROVADA" && <button className="btn-secondary text-sm" onClick={() => void acao(o, "aprovar")}>{o.status === "PENDENTE_FALTA" ? "Tentar aprovar de novo" : "Aprovar (reservar)"}</button>}
              {producao && aberta && <button className="btn-primary text-sm" onClick={() => setConcluindo(o)}>Concluir produção</button>}
              {producao && aberta && <button className="btn-secondary text-sm text-red-700" onClick={() => void acao(o, "cancelar")}>Cancelar</button>}
              {o.status === "CONCLUIDA" && <button className="btn-secondary text-sm" onClick={() => void verRastro(o)}>Lotes usados</button>}
              {gestor && o.status === "CONCLUIDA" && <button className="btn-secondary text-sm text-red-700" onClick={() => void estornar(o)}>Estornar</button>}
              {!["CONCLUIDA", "ESTORNADA"].includes(o.status) && <BotaoExcluir tipo="EXCLUIR_PRODUCAO" id={o.id} nome={`Produção #${o.numero}`} aoConcluir={() => void recarregar()} className="px-1 text-xs font-semibold text-red-700 underline" />}
            </div>
            {rastro?.id === o.id && (
              <ul className="space-y-1 rounded-lg bg-crosta-50 p-2 text-xs">{rastro.linhas.map((l, i) => <li key={i}>{l.tipo === "PRODUCAO_ENTRADA" ? "➕ Produzido" : l.tipo === "ESTORNO" ? "↩ Estorno" : "➖ Consumido"}: {l.item} {qtd(l.quantity, l.unidade)}{l.lote ? ` · lote ${l.lote}` : ""}{l.validade ? ` (val. ${dataBR(l.validade)})` : ""}</li>)}</ul>
            )}
          </div>
        );
      })}
      {concluindo && <Concluir o={concluindo} onFechar={() => setConcluindo(null)} onOk={async (t) => { setConcluindo(null); setMsg({ ok: true, t }); await recarregar(); }} />}
    </div>
  );
}

function Concluir({ o, onFechar, onOk }: { o: Ordem; onFechar: () => void; onOk: (t: string) => void }) {
  const [real, setReal] = useState(o.previsto);
  const [cons, setCons] = useState<Record<string, string>>(Object.fromEntries(o.linhas.map((l) => [l.itemId, l.previsto])));
  const [motivo, setMotivo] = useState("");
  const [validade, setValidade] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const num = (t: string) => Number(t.replace(",", "."));
  const mudou = num(real) !== Number(o.previsto) || o.linhas.some((l) => num(cons[l.itemId]) !== Number(l.previsto));

  async function confirmar() {
    setOcupado(true); setErro(null);
    const r = await api<{ numero: number }>(`producao/${o.id}`, { corpo: { acao: "concluir", rendimentoReal: real, motivoDiferenca: motivo || null, validade: validade || null, consumos: o.linhas.map((l) => ({ itemId: l.itemId, quantity: cons[l.itemId] })) } });
    setOcupado(false);
    if (!r.ok) { setErro(r.message); return; }
    onOk(`Produção #${o.numero} concluída: insumos baixados e ${qtd(real, o.unidade)} de ${o.produto} entraram no estoque.`);
  }
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-3 sm:items-center">
      <div className="max-h-[92vh] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl bg-white p-4">
        <h3 className="font-display text-xl font-semibold text-vinho-500">Concluir #{o.numero} · {o.produto}</h3>
        <p className="text-xs text-carvao-500">Confira o que foi realmente usado e o que realmente saiu. Se for diferente do planejado, explique o motivo.</p>
        <label className="block"><span className="field-label">Rendimento real (previsto {qtd(o.previsto, o.unidade)})</span><input className="field-input text-lg" inputMode="decimal" value={real} onChange={(e) => setReal(e.target.value)} /></label>
        {o.linhas.map((l) => (
          <label key={l.itemId} className="block"><span className="field-label">{l.nome} usado (previsto {qtd(l.previsto, l.unidade)})</span><input className="field-input" inputMode="decimal" value={cons[l.itemId]} onChange={(e) => setCons({ ...cons, [l.itemId]: e.target.value })} /></label>
        ))}
        {mudou && <label className="block"><span className="field-label">Motivo da diferença</span><input className="field-input" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: queimou 2 porções" /></label>}
        <label className="block"><span className="field-label">Validade do produto feito (se o item controla validade)</span><input type="date" className="field-input" value={validade} onChange={(e) => setValidade(e.target.value)} /></label>
        {erro && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{erro}</p>}
        <div className="grid grid-cols-2 gap-2"><button className="btn-secondary" onClick={onFechar}>Voltar</button><button className="btn-primary" disabled={ocupado} onClick={() => void confirmar()}>{ocupado ? "Salvando…" : "Confirmar produção"}</button></div>
      </div>
    </div>
  );
}

function Receitas({ receitas, gestor, recarregar, setMsg }: { receitas: Receita[]; gestor: boolean; recarregar: () => Promise<void>; setMsg: SetMsg }) {
  const [edit, setEdit] = useState<{ id?: string; produto: ItemBusca | null; produtoNome: string; unidade: string; nome: string; rendimento: string; linhas: { itemId: string; nome: string; unidade: string; quantity: string }[] } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function salvar() {
    if (!edit) return;
    setOcupado(true); setMsg(null);
    const corpo = { produtoId: edit.produto?.id, nome: edit.nome || null, rendimento: edit.rendimento, linhas: edit.linhas.map((l) => ({ itemId: l.itemId, quantity: l.quantity })) };
    const r = edit.id ? await api(`receitas/${edit.id}`, { method: "PUT", corpo }) : await api("receitas", { corpo });
    setOcupado(false);
    if (!r.ok) { setMsg({ ok: false, t: r.message ?? "" }); return; }
    setMsg({ ok: true, t: edit.id ? "Receita atualizada (nova versão). Ordens antigas continuam na versão em que foram feitas." : "Receita criada." });
    setEdit(null); await recarregar();
  }

  async function pedirReceita() {
    const texto = await pedirTexto("Qual receita você precisa que seja cadastrada? Explique (nome, o que leva, quanto rende). A Administração vai analisar.", { titulo: "Pedir receita nova", botao: "Enviar pedido" });
    if (!texto) return;
    const r = await api<{ numero: number }>("solicitacoes", { corpo: { kind: "OUTRO", reason: `Cadastrar receita nova: ${texto}` } });
    if (!r.ok) void avisar(r.message ?? "", "Não foi possível"); else void avisar(`Pedido #${r.data.numero} enviado. Você recebe a resposta aqui no sistema.`, "Pedido enviado");
  }

  if (edit) return (
    <div className="space-y-3">
      <div className="card space-y-3">
        <h3 className="font-display text-lg font-semibold text-vinho-500">{edit.id ? "Editar receita" : "Nova receita"}</h3>
        {!edit.id && (edit.produto ? <p className="text-sm">Produto final: <b>{edit.produto.name}</b> <button className="text-xs font-semibold text-vinho-500 underline" onClick={() => setEdit({ ...edit, produto: null })}>trocar</button></p> : <><p className="field-label">Produto final (o que a receita produz)</p><BuscaItem tipos={["PRODUTO_FABRICADO", "MERCADORIA"]} onEscolher={(i) => setEdit({ ...edit, produto: i, produtoNome: i.name, unidade: i.unit, nome: edit.nome || i.name })} placeholder="Buscar o produto fabricado" /><p className="text-xs text-carvao-500">O produto precisa estar cadastrado como “Produto fabricado”.</p></>)}
        {edit.produto && <label className="block"><span className="field-label">1 receita rende quanto? ({UNIDADES[edit.unidade]})</span><input className="field-input" inputMode="decimal" value={edit.rendimento} onChange={(e) => setEdit({ ...edit, rendimento: e.target.value })} placeholder="Ex.: 20" /></label>}
      </div>
      {edit.produto && (
        <div className="card space-y-3">
          <p className="field-label">Ingredientes e embalagens (por 1 receita)</p>
          {edit.linhas.map((l, i) => (
            <div key={l.itemId} className="grid grid-cols-[1fr_6rem_auto] items-center gap-2">
              <span className="truncate text-sm font-semibold">{l.nome}</span>
              <input className="field-input" inputMode="decimal" value={l.quantity} placeholder={UNIDADES[l.unidade]} onChange={(e) => setEdit({ ...edit, linhas: edit.linhas.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)) })} />
              <button className="px-2 font-semibold text-red-700" onClick={() => setEdit({ ...edit, linhas: edit.linhas.filter((_, j) => j !== i) })}>✕</button>
            </div>
          ))}
          <BuscaItem onEscolher={(i) => !edit.linhas.some((l) => l.itemId === i.id) && i.id !== edit.produto?.id && setEdit({ ...edit, linhas: [...edit.linhas, { itemId: i.id, nome: i.name, unidade: i.unit, quantity: "" }] })} placeholder="Adicionar insumo" />
        </div>
      )}
      <div className="grid grid-cols-2 gap-2"><button className="btn-secondary" onClick={() => setEdit(null)}>Voltar</button><button className="btn-primary" disabled={ocupado || !edit.produto} onClick={() => void salvar()}>{ocupado ? "Salvando…" : "Salvar receita"}</button></div>
    </div>
  );

  return (
    <div className="space-y-3">
      {gestor && <button className="btn-primary text-sm" onClick={() => setEdit({ produto: null, produtoNome: "", unidade: "UN", nome: "", rendimento: "", linhas: [] })}>+ Nova receita</button>}
      {!gestor && <button className="btn-secondary text-sm" onClick={() => void pedirReceita()}>Pedir uma receita nova</button>}
      {receitas.length === 0 && <p className="card text-sm text-carvao-500">Nenhuma receita cadastrada.</p>}
      {receitas.map((r) => (
        <div key={r.id} className="card space-y-1">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-semibold">{r.nome} <span className="text-xs font-normal text-carvao-500">v{r.versao}{!r.ativa && " · inativa"}</span><span className="block text-xs font-normal text-carvao-500">1 receita rende {qtd(r.rendimento, r.unidade)} de {r.produto}</span></p>
            {gestor && <button className="text-sm font-semibold text-vinho-500" onClick={() => setEdit({ id: r.id, produto: { id: r.produtoId, name: r.produto, unit: r.unidade } as ItemBusca, produtoNome: r.produto, unidade: r.unidade, nome: r.nome, rendimento: r.rendimento, linhas: r.linhas.map((l) => ({ itemId: l.itemId, nome: l.nome, unidade: l.unidade, quantity: l.quantity })) })}>Editar</button>}
          </div>
          <ul className="text-sm text-carvao-700">{r.linhas.map((l) => <li key={l.itemId}>• {l.nome}: {qtd(l.quantity, l.unidade)}{!l.controlado && " (não controla saldo)"}</li>)}</ul>
          <div className="text-right"><BotaoExcluir tipo="EXCLUIR_RECEITA" id={r.id} nome={r.nome} aoConcluir={() => void recarregar()} /></div>
          {r.custoPorReceitaCents !== null && <p className="text-xs text-carvao-500">Custo estimado: {reais(r.custoPorReceitaCents)} por receita{r.custoPorUnidadeCents !== null && ` · ${reais(r.custoPorUnidadeCents)} por ${UNIDADES[r.unidade]}`}</p>}
        </div>
      ))}
    </div>
  );
}
