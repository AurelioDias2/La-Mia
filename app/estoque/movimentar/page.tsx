"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { BuscaItem, type ItemBusca } from "@/components/estoque/BuscaItem";
import { api, hojeISO, MOTIVOS_SAIDA, novaChave, qtd, UNIDADES } from "@/components/estoque/util";
import { useNivel } from "@/components/estoque/NivelContext";
import { avisar, pedirTexto } from "@/lib/dialogo";

type Linha = { k: string; item: ItemBusca; qtd: string; unit: string; lote: string; validade: string; custo: string; quarentena: boolean };
type Prev = { itemId: string; nome: string; atual: string; ficara: string; negativo: boolean };
const COMPAT: Record<string, string[]> = { KG: ["KG", "G"], G: ["G", "KG"], L: ["L", "ML"], ML: ["ML", "L"], UN: ["UN"] };
const ABAS = [["entrada", "Entrada"], ["saida", "Saída"], ["baixa", "Baixa diária"], ["transferencia", "Transferir"], ["devolucao", "Devolução de cliente"]] as const;
const nova = (item: ItemBusca): Linha => ({ k: novaChave(), item, qtd: "", unit: item.unit, lote: "", validade: "", custo: "", quarentena: false });

function Conteudo() {
  const router = useRouter();
  const sp = useSearchParams();
  const { gestor } = useNivel();
  const aba = (ABAS.find((a) => a[0] === sp.get("aba"))?.[0] ?? "entrada") as (typeof ABAS)[number][0];
  const itemInicial = sp.get("item");

  const [locais, setLocais] = useState<{ id: string; name: string }[]>([]);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [chave, setChave] = useState(novaChave());
  const [origem, setOrigem] = useState("");
  const [motivo, setMotivo] = useState("USO_AVULSO");
  const [nota, setNota] = useState("");
  const [destinos, setDestinos] = useState<{ id: string; name: string; active: boolean }[]>([]);
  const [setor, setSetor] = useState("");
  const [local, setLocal] = useState("");
  const [destino, setDestino] = useState("");
  const [dia, setDia] = useState(hojeISO());
  const [prev, setPrev] = useState<Prev[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [baixa, setBaixa] = useState<{ jaFeita: boolean; registrados: { itemId: string; nome: string; unidade: string; total: string; porOrigem: Record<string, string>; daBaixaDiaria: boolean }[] } | null>(null);

  const carregarDestinos = useCallback(async () => { const r = await api<{ destinos: { id: string; name: string; active: boolean }[] }>("destinos"); if (r.ok) setDestinos(r.data.destinos.filter((d) => d.active)); }, []);
  useEffect(() => { void carregarDestinos(); }, [carregarDestinos]);
  useEffect(() => { void api<{ locais: { id: string; name: string }[] }>("locais").then((r) => { if (r.ok) { setLocais(r.data.locais); setLocal((l) => l || r.data.locais[0]?.id || ""); } }); }, []);
  const add = useCallback((i: ItemBusca) => setLinhas((l) => (l.some((x) => x.item.id === i.id) ? l : [...l, nova(i)])), []);
  useEffect(() => {
    if (!itemInicial) return;
    void api<{ item: ItemBusca }>(`itens/${itemInicial}`).then((r) => { if (r.ok) setLinhas([nova(r.data.item)]); });
  }, [itemInicial]);

  // Troca de aba: limpa a lista (cada operação tem suas regras), mas mantém o item que veio da ficha.
  const irPara = (a: string) => { setLinhas([]); setMsg(null); setPrev([]); setChave(novaChave()); router.replace(`/estoque/movimentar?aba=${a}`); };

  useEffect(() => { if (aba === "baixa") router.replace("/estoque/baixa-diaria"); }, [aba, router]);
  const saidas = aba === "saida" || aba === "baixa" || aba === "transferencia";
  const quantidades = useMemo(() => linhas.map((l) => ({ itemId: l.item.id, quantity: l.qtd.replace(",", ".") })), [linhas]);
  useEffect(() => {
    if (!saidas || linhas.length === 0 || linhas.some((l) => !l.qtd.trim() || Number.isNaN(Number(l.qtd.replace(",", "."))))) { setPrev([]); return; }
    const id = setTimeout(async () => {
      const r = await api<{ linhas: Prev[] }>("prever", { corpo: { linhas: linhas.map((l) => ({ itemId: l.item.id, quantity: `-${l.qtd.trim()}`, locationId: local || null })) } });
      // a prévia usa a unidade do item: quando a linha está em outra unidade o servidor converte na hora de gravar
      if (r.ok) setPrev(r.data.linhas);
    }, 300);
    return () => clearTimeout(id);
  }, [linhas, local, saidas, quantidades]);

  useEffect(() => {
    if (aba !== "baixa") return;
    void api<NonNullable<typeof baixa>>(`baixa-diaria?dia=${dia}`).then((r) => r.ok && setBaixa(r.data));
  }, [aba, dia, msg]);

  const up = (k: string, p: Partial<Linha>) => setLinhas((l) => l.map((x) => (x.k === k ? { ...x, ...p } : x)));
  const algumNegativo = prev.some((p) => p.negativo) && linhas.every((l) => l.unit === l.item.unit);

  async function confirmar() {
    setMsg(null);
    if (linhas.length === 0) { setMsg({ ok: false, t: "Escolha pelo menos um item." }); return; }
    if (aba === "saida" && motivo === "USO_LOJA" && !setor) { setMsg({ ok: false, t: "Diga para onde foi (ex.: Frente da loja)." }); return; }
    const faltaQtd = linhas.find((l) => !l.qtd.trim());
    if (faltaQtd) { setMsg({ ok: false, t: `Informe a quantidade de ${faltaQtd.item.name}.` }); return; }
    setEnviando(true);
    let r;
    const itens = linhas.map((l) => ({ itemId: l.item.id, quantity: l.qtd, unit: l.unit }));
    if (aba === "entrada") {
      r = await api("entrada", { corpo: { chave, locationId: local || null, origin: origem || null, dia, linhas: linhas.map((l) => ({ ...itens.find((x) => x.itemId === l.item.id)!, lotCode: l.lote || null, expiresAt: l.validade || null, loteStatus: l.quarentena ? "QUARENTENA" : "UTIL", ...(gestor && l.custo ? { costCents: l.custo } : {}) })) } });
    } else if (aba === "saida") {
      r = await api("saida", { corpo: { chave, locationId: local || null, reason: motivo, destination: setor || null, note: nota || null, dia, linhas: itens } });
    } else if (aba === "baixa") {
      r = await api("baixa-diaria", { corpo: { chave, dia, linhas: itens } });
    } else if (aba === "transferencia") {
      r = await api("transferencia", { corpo: { chave, origemId: local, destinoId: destino, itemId: linhas[0].item.id, quantity: linhas[0].qtd, unit: linhas[0].unit, note: nota || null } });
    } else {
      r = await api("devolucao", { corpo: { chave, itemId: linhas[0].item.id, quantity: linhas[0].qtd, note: nota || null, locationId: local || null } });
    }
    setEnviando(false);
    if (!r.ok) { setMsg({ ok: false, t: r.message ?? "Erro." }); return; } // mantém tudo digitado; a mesma chave evita duplicar se o envio tinha chegado
    setMsg({ ok: true, t: (r.data as { repetido?: boolean })?.repetido ? "Esse envio já tinha sido registrado (não foi duplicado)." : "Registrado! O saldo já foi atualizado." });
    setLinhas([]); setPrev([]); setNota(""); setChave(novaChave());
  }

  async function reabrir() {
    const m = await pedirTexto(`Reabrir a baixa diária de ${dia.split("-").reverse().join("/")}? Isso estorna todas as baixas desse dia (o original fica no histórico). Explique o motivo:`, { titulo: "Reabrir baixa diária", botao: "Reabrir", perigo: true });
    if (!m) return;
    const r = await api("baixa-diaria", { method: "DELETE", corpo: { dia, motivo: m } });
    if (!r.ok) void avisar(r.message ?? "", "Não foi possível reabrir"); else setMsg({ ok: true, t: "Dia reaberto: as baixas foram estornadas." });
  }

  async function novoDestino() {
    const nome = await pedirTexto("Nome do novo destino (ex.: Balcão, Salão, Eventos):", { titulo: "Novo destino", botao: "Cadastrar" });
    if (!nome) return;
    const r = await api<{ name: string }>("destinos", { corpo: { name: nome } });
    if (!r.ok) { void avisar(r.message ?? "", "Não foi possível"); return; }
    await carregarDestinos(); setSetor(r.data.name);
  }
  const unico = aba === "transferencia" || aba === "devolucao";
  const titulo = { entrada: "Entrada de mercadoria", saida: "Saída", baixa: "Baixa diária", transferencia: "Transferência entre locais", devolucao: "Devolução de cliente" }[aba];

  return (
    <div className="space-y-4">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {ABAS.map(([k, t]) => <button key={k} onClick={() => irPara(k)} className={`whitespace-nowrap rounded-full border px-4 py-2 text-sm font-semibold ${aba === k ? "border-vinho-500 bg-vinho-500 text-white" : "border-carvao-100 bg-white text-carvao-700"}`}>{t}</button>)}
      </div>
      <h1 className="font-display text-2xl font-semibold text-vinho-500">{titulo}</h1>

      <div className="card space-y-3">
        {(aba === "entrada" || aba === "saida" || aba === "baixa") && (
          <label className="block"><span className="field-label">Dia da operação</span><input type="date" className="field-input" value={dia} max={hojeISO()} onChange={(e) => setDia(e.target.value)} /></label>
        )}
        {aba === "entrada" && <label className="block"><span className="field-label">Origem (fornecedor, loja…)</span><input className="field-input" value={origem} onChange={(e) => setOrigem(e.target.value)} placeholder="Ex.: Moinho Sul" /></label>}
        {aba === "saida" && (
          <label className="block"><span className="field-label">Motivo da saída</span>
            <select className="field-input" value={motivo} onChange={(e) => setMotivo(e.target.value)}>{MOTIVOS_SAIDA.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        )}
        {aba === "saida" && (
          <div className="block">
            <span className="field-label">Para onde vai {motivo === "USO_LOJA" ? "(obrigatório)" : "(setor / destino)"}</span>
            <div className="flex gap-2">
              <select className="field-input flex-1" value={setor} onChange={(e) => setSetor(e.target.value)}>
                <option value="">{motivo === "USO_LOJA" ? "Escolha…" : "Não informar"}</option>
                {destinos.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
              </select>
              {gestor && <button type="button" className="btn-secondary px-3 text-sm" onClick={() => void novoDestino()}>+ Novo</button>}
            </div>
            {destinos.length === 0 && <span className="mt-1 block text-xs text-carvao-500">Nenhum destino cadastrado ainda{gestor ? ": use “+ Novo”." : ". Peça ao Gestor para cadastrar."}</span>}
          </div>
        )}
        {locais.length > 1 && aba !== "baixa" && (
          <label className="block"><span className="field-label">{aba === "transferencia" ? "Sai de" : "Local"}</span>
            <select className="field-input" value={local} onChange={(e) => setLocal(e.target.value)}>{locais.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        )}
        {aba === "transferencia" && (
          <label className="block"><span className="field-label">Vai para</span>
            <select className="field-input" value={destino} onChange={(e) => setDestino(e.target.value)}><option value="">Escolha…</option>{locais.filter((l) => l.id !== local).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        )}
        {aba === "transferencia" && locais.length < 2 && <p className="text-sm text-amber-800">Só existe um local. Crie outro em Ajustes para poder transferir.</p>}
      </div>

      {aba === "baixa" && baixa && (
        <div className="card space-y-2 text-sm">
          <p className="field-label">Já registrado em {dia.split("-").reverse().join("/")} (não precisa baixar de novo)</p>
          {baixa.registrados.length === 0 && <p className="text-carvao-500">Nenhuma saída registrada nesse dia.</p>}
          {baixa.registrados.map((r) => (
            <p key={r.itemId} className="flex justify-between gap-3"><span>{r.nome} <span className="text-xs text-carvao-500">({Object.keys(r.porOrigem).map((o) => o === "PRODUCAO" ? "produção" : o === "BAIXA_DIARIA" ? "baixa diária" : o.replace(/_/g, " ").toLowerCase()).join(", ")})</span></span><b>{qtd(r.total, r.unidade)}</b></p>
          ))}
          {baixa.jaFeita && gestor && <button className="btn-secondary text-sm" onClick={() => void reabrir()}>Reabrir esse dia (estornar baixas)</button>}
          {baixa.jaFeita && !gestor && <p className="text-xs text-amber-800">Esse dia já tem baixa diária. Só o Gestor pode reabrir.</p>}
        </div>
      )}

      <div className="card space-y-3">
        <p className="field-label">{unico ? "Item" : "Itens"}</p>
        {(!unico || linhas.length === 0) && <BuscaItem onEscolher={(i) => (unico ? setLinhas([nova(i)]) : add(i))} placeholder="Buscar item ou ler código" />}
        {linhas.map((l) => {
          const p = prev.find((x) => x.itemId === l.item.id);
          const exige = aba === "entrada" && l.item.trackLots;
          return (
            <div key={l.k} className="space-y-2 rounded-xl border border-carvao-100 p-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-semibold">{l.item.name}<span className="block text-xs font-normal text-carvao-500">disponível agora: {qtd(l.item.disponivel, l.item.unit)}</span></p>
                <button type="button" className="text-sm font-semibold text-red-700" onClick={() => setLinhas((x) => x.filter((y) => y.k !== l.k))}>✕</button>
              </div>
              <div className="flex gap-2">
                <input className="field-input flex-1 text-lg" inputMode="decimal" placeholder="Quantidade" value={l.qtd} onChange={(e) => up(l.k, { qtd: e.target.value })} />
                <select className="field-input w-24" value={l.unit} onChange={(e) => up(l.k, { unit: e.target.value })}>{COMPAT[l.item.unit].map((u) => <option key={u} value={u}>{UNIDADES[u]}</option>)}</select>
              </div>
              {aba === "entrada" && (
                <div className="grid grid-cols-2 gap-2">
                  <input className="field-input" placeholder={exige ? "Lote (obrigatório)" : "Lote (opcional)"} value={l.lote} onChange={(e) => up(l.k, { lote: e.target.value })} />
                  <input type="date" className="field-input" title="Validade" value={l.validade} onChange={(e) => up(l.k, { validade: e.target.value })} />
                  {gestor && <input className="field-input" inputMode="decimal" placeholder={`Custo por ${UNIDADES[l.item.unit]} (R$)`} value={l.custo} onChange={(e) => up(l.k, { custo: e.target.value })} />}
                  <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={l.quarentena} onChange={(e) => up(l.k, { quarentena: e.target.checked })} /> Quarentena (não usar ainda)</label>
                </div>
              )}
              {p && l.unit === l.item.unit && <p className={`text-sm font-semibold ${p.negativo ? "text-red-700" : "text-carvao-700"}`}>{p.negativo ? "⛔ Saldo insuficiente: " : "Vai ficar: "}{qtd(p.atual, l.item.unit)} → {qtd(p.ficara, l.item.unit)}</p>}
            </div>
          );
        })}
        {(aba === "saida" || aba === "transferencia" || aba === "devolucao") && <label className="block"><span className="field-label">Observação (opcional)</span><input className="field-input" value={nota} onChange={(e) => setNota(e.target.value)} /></label>}
      </div>

      {msg && <p className={`card text-sm font-semibold ${msg.ok ? "border-green-300 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>{msg.t}</p>}
      <button type="button" disabled={enviando || linhas.length === 0 || algumNegativo} onClick={() => void confirmar()} className="btn-primary w-full py-3 text-base disabled:opacity-50">
        {enviando ? "Registrando…" : algumNegativo ? "Saldo insuficiente" : "Confirmar"}
      </button>
    </div>
  );
}
export default function Movimentar() { return <Suspense><Conteudo /></Suspense>; }
