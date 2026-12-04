"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { ItemForm, type ItemInicial } from "@/components/estoque/ItemForm";
import { Escaner } from "@/components/estoque/Escaner";
import { api, dataBR, horaBR, qtd, reais, ROTULO_MOV, TIPOS, UNIDADES } from "@/components/estoque/util";
import { useNivel } from "@/components/estoque/NivelContext";
import { avisar, confirmarAcao, pedirTexto } from "@/lib/dialogo";
import { novaChave } from "@/components/estoque/util";
import { Selo, SeloSituacao, ROTULO_PENDENCIA } from "@/components/estoque/ui";

type Detalhes = {
  subcategory: string | null; brand: string | null; description: string | null; notes: string | null; storageCondition: string | null; shelfLifeAfterOpeningDays: number | null; maxQty: string | null; criticalQty: string | null; leadTimeDays: number | null;
  defaultLocation: string | null; situacao: string | null; pendencias: string[]; bloqueado: string; emTransito: string; proximaValidade: string | null; ultimaEntrada: { quando: string; quantidade: string } | null; ultimaSaida: { quando: string; quantidade: string } | null;
  custoMedioCents: number | null; ultimoCustoCents: number | null; valorEmEstoqueCents: number | null;
};
type Ficha = {
  detalhes: Detalhes;
  item: { id: string; internalCode: string; name: string; type: string; unit: string; category: string | null; active: boolean; controlled: boolean; trackLots: boolean; temFoto: boolean; aliases: string[]; minQty: string | null; targetQty: string | null; safetyQty: string | null; costCents: number | null; preferredSupplierId: string | null; fornecedor: string | null; receitaId: string | null; fisico: string; utilizavel: string; reservado: string; disponivel: string; indisponivel: string; zerado: boolean; abaixoMinimo: boolean; codes: { id: string; code: string; kind: string }[] };
  embalagens: { id: string; name: string; quantity: string }[];
  fornecedores: { supplierId: string; nome: string; preferido: boolean; precoCents: number | null; prazoDias: number; embalagem: string | null }[];
  locais: { id: string; name: string; fisico: string; utilizavel: string }[];
  lotes: { id: string; code: string; expiresAt: string | null; validadeEfetiva: string | null; aberta: boolean; abertaEm: string | null; sublote: boolean; fornecedor: string | null; status: string; vencido: boolean; saldo: string }[];
  historico: { id: string; kind: string; quantity: string; reason: string | null; note: string | null; origin: string | null; local: string; lote: string | null; dataOperacional: string; registradoEm: string; usuario: string; refType: string | null; estornado: boolean; ehEstorno: boolean; custoCents: number | null }[];
};
const reaisTxt = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2).replace(".", ","));

export default function FichaItem() {
  const { id } = useParams<{ id: string }>();
  const { gestor } = useNivel();
  const [f, setF] = useState<Ficha | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);
  const [fornecedores, setForn] = useState<{ id: string; name: string }[]>([]);
  const [scan, setScan] = useState(false);
  const [novoCodigo, setNovoCodigo] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const r = await api<Ficha>(`itens/${id}`);
    if (r.ok) setF(r.data); else setErro(r.message);
  }, [id]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { if (gestor) void api<{ fornecedores: { id: string; name: string }[] }>("fornecedores").then((r) => r.ok && setForn(r.data.fornecedores)); }, [gestor]);

  async function addCodigo(c: string) {
    setMsg(null);
    const r = await api(`itens/${id}/codigos`, { corpo: { code: c } });
    if (!r.ok) { setMsg(r.message); return; }
    setNovoCodigo(""); void carregar();
  }
  async function tirarCodigo(codeId: string) {
    if (!(await confirmarAcao("Remover esse código do item?", { perigo: true }))) return;
    const r = await api(`itens/${id}/codigos?codeId=${codeId}`, { method: "DELETE" });
    if (!r.ok) void avisar(r.message ?? ""); else void carregar();
  }
  async function trocarFoto(file: File | undefined) {
    if (!file) return;
    const form = new FormData(); form.append("foto", file);
    const r = await api(`itens/${id}/foto`, { form });
    if (!r.ok) void avisar(r.message ?? ""); else void carregar();
  }
  async function abrirEmbalagem(lotId: string) {
    const q = await pedirTexto("Quanto foi aberto? (na unidade do item)", { titulo: "Abrir embalagem", botao: "Abrir", valorInicial: "1" });
    if (!q) return;
    const r = await api<{ code: string; validadeEfetiva: string }>("lotes/abrir", { corpo: { chave: novaChave(), lotId, quantity: q } });
    if (!r.ok) void avisar(r.message ?? "", "Não foi possível abrir"); else { void avisar(`Criado o lote ${r.data.code}. Passa a valer até ${dataBR(r.data.validadeEfetiva)}.`, "Embalagem aberta"); void carregar(); }
  }
  async function estornar(movId: string) {
    const motivo = await pedirTexto("Explique por que está estornando esse lançamento. O original continua no histórico e o estorno fica ligado a ele:", { titulo: "Estornar lançamento", botao: "Estornar", perigo: true });
    if (!motivo) return;
    const r = await api("estorno", { corpo: { movementId: movId, motivo } });
    if (!r.ok) void avisar(r.message ?? "", "Não foi possível estornar"); else void carregar();
  }

  if (erro) return <p className="card text-sm text-red-700">{erro}</p>;
  if (!f) return <p className="text-sm text-carvao-500">Carregando…</p>;
  const it = f.item;
  const inicial: ItemInicial = { id: it.id, name: it.name, type: it.type, unit: it.unit, category: it.category ?? "", aliases: it.aliases.join(", "), codigos: [], cost: reaisTxt(it.costCents), min: it.minQty ?? "", target: it.targetQty ?? "", safety: it.safetyQty ?? "", controlled: it.controlled, trackLots: it.trackLots, active: it.active, supplierId: it.preferredSupplierId ?? "", packagings: f.embalagens.map((e) => ({ name: e.name, quantity: e.quantity })), subcategory: f.detalhes.subcategory ?? "", brand: f.detalhes.brand ?? "", description: f.detalhes.description ?? "", notes: f.detalhes.notes ?? "", storageCondition: f.detalhes.storageCondition ?? "", shelfLife: f.detalhes.shelfLifeAfterOpeningDays?.toString() ?? "", max: f.detalhes.maxQty ?? "", critical: f.detalhes.criticalQty ?? "", leadTime: f.detalhes.leadTimeDays?.toString() ?? "" };

  if (editando) return (
    <div className="space-y-4">
      <button className="text-sm font-semibold text-vinho-500" onClick={() => setEditando(false)}>← Voltar para a ficha</button>
      <h1 className="font-display text-2xl font-semibold text-vinho-500">Editar {it.name}</h1>
      <ItemForm inicial={inicial} fornecedores={fornecedores} unidadeTravada={f.historico.length > 0} onSalvo={() => { setEditando(false); void carregar(); }} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="card flex gap-4">
        <label className="relative h-24 w-24 flex-none cursor-pointer overflow-hidden rounded-xl bg-crosta-100" title="Trocar foto">
          {it.temFoto ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={`/api/estoque/itens/${it.id}/foto`} alt={it.name} className="h-full w-full object-cover" /> : <span className="flex h-full w-full items-center justify-center text-3xl">📷</span>}
          <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void trocarFoto(e.target.files?.[0])} />
        </label>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-xl font-semibold leading-tight text-vinho-500">{it.name}{!it.active && <span className="ml-2 text-sm text-carvao-500">(inativo)</span>}</h1>
          <p className="text-xs text-carvao-500">{it.internalCode} · {TIPOS[it.type]} · unidade: {UNIDADES[it.unit]}{it.category ? ` · ${it.category}` : ""}</p>
          {it.fornecedor && <p className="text-xs text-carvao-500">Fornecedor: {it.fornecedor}</p>}
          {!it.controlled && <p className="text-xs font-semibold text-carvao-700">Não controla saldo (entra só em receitas).</p>}
          {it.controlled && <p className="mt-1"><SeloSituacao s={f.detalhes.situacao} /></p>}
          {f.detalhes.pendencias.length > 0 && <p className="mt-1 flex flex-wrap gap-1">{f.detalhes.pendencias.map((p) => <Selo key={p} cor="bg-violet-100 text-violet-800">{ROTULO_PENDENCIA[p]}</Selo>)}</p>}
        </div>
      </div>

      {it.controlled && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[["Saldo físico", qtd(it.fisico, it.unit)], ["Reservado", qtd(it.reservado, it.unit)], ["Disponível", qtd(it.disponivel, it.unit)], ["Mínimo", it.minQty ? qtd(it.minQty, it.unit) : "—"]].map(([t, v]) => (
            <div key={t} className="card py-3 text-center"><p className="text-[11px] uppercase tracking-wide text-carvao-500">{t}</p><p className="text-lg font-bold text-carvao-900">{v}</p></div>
          ))}
          {Number(it.indisponivel) !== 0 && <p className="col-span-full text-xs text-amber-800">⚠ {qtd(it.indisponivel, it.unit)} estão vencidos ou em quarentena (não entram no saldo utilizável).</p>}
        </div>
      )}
      {it.controlled && (
        <section className="card grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <p><span className="field-label">Bloqueado/vencido: </span>{qtd(f.detalhes.bloqueado, it.unit)}</p>
          <p><span className="field-label">Em trânsito (pedidos): </span>{qtd(f.detalhes.emTransito, it.unit)}</p>
          <p><span className="field-label">Próxima validade: </span>{dataBR(f.detalhes.proximaValidade)}</p>
          <p><span className="field-label">Última entrada: </span>{f.detalhes.ultimaEntrada ? `${qtd(f.detalhes.ultimaEntrada.quantidade, it.unit)} em ${horaBR(f.detalhes.ultimaEntrada.quando)}` : "—"}</p>
          <p><span className="field-label">Última saída: </span>{f.detalhes.ultimaSaida ? `${qtd(f.detalhes.ultimaSaida.quantidade, it.unit)} em ${horaBR(f.detalhes.ultimaSaida.quando)}` : "—"}</p>
          {f.detalhes.maxQty && <p><span className="field-label">Máximo: </span>{qtd(f.detalhes.maxQty, it.unit)}</p>}
          {f.detalhes.criticalQty && <p><span className="field-label">Crítico: </span>{qtd(f.detalhes.criticalQty, it.unit)}</p>}
          {f.detalhes.leadTimeDays !== null && <p><span className="field-label">Prazo de entrega: </span>{f.detalhes.leadTimeDays} dia(s)</p>}
          {f.detalhes.storageCondition && <p><span className="field-label">Armazenamento: </span>{f.detalhes.storageCondition}</p>}
          {f.detalhes.shelfLifeAfterOpeningDays && <p><span className="field-label">Validade depois de aberto: </span>{f.detalhes.shelfLifeAfterOpeningDays} dia(s)</p>}
          {f.detalhes.brand && <p><span className="field-label">Marca: </span>{f.detalhes.brand}</p>}
          {f.detalhes.notes && <p className="sm:col-span-2"><span className="field-label">Observações: </span>{f.detalhes.notes}</p>}
          {f.detalhes.custoMedioCents !== null && <p><span className="field-label">Custo médio: </span>{reais(f.detalhes.custoMedioCents)} · último {reais(f.detalhes.ultimoCustoCents)}</p>}
          {f.detalhes.valorEmEstoqueCents !== null && <p><span className="field-label">Valor em estoque: </span>{reais(f.detalhes.valorEmEstoqueCents)}</p>}
        </section>
      )}

      {it.controlled && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Link href={`/estoque/movimentar?aba=entrada&item=${it.id}`} className="btn-primary text-center text-sm">⬇ Entrada</Link>
          <Link href={`/estoque/movimentar?aba=saida&item=${it.id}`} className="btn-secondary text-center text-sm">⬆ Saída</Link>
          <Link href={`/estoque/movimentar?aba=transferencia&item=${it.id}`} className="btn-secondary text-center text-sm">⇄ Transferir</Link>
          <Link href={gestor ? `/estoque/itens/${it.id}/extrato` : `/estoque/etiquetas?item=${it.id}`} className="btn-secondary text-center text-sm">{gestor ? "Extrato" : "Etiqueta"}</Link>
        </div>
      )}
      <div className="flex gap-3 text-sm font-semibold text-vinho-500">
        <button onClick={() => setEditando(true)}>✏️ Editar item</button>
        {it.receitaId && <Link href="/estoque/producao">🧁 Ver receita</Link>}
      </div>

      {f.locais.length > 1 && (
        <section className="card space-y-1"><h3 className="field-label">Por local</h3>
          {f.locais.map((l) => <p key={l.id} className="flex justify-between text-sm"><span>{l.name}</span><span className="font-semibold">{qtd(l.fisico, it.unit)}</span></p>)}
        </section>
      )}

      {f.lotes.length > 0 && (
        <section className="card space-y-1"><h3 className="field-label">Lotes e validade</h3>
          {f.lotes.map((l) => (
            <p key={l.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{l.code} · validade {dataBR(l.validadeEfetiva ?? l.expiresAt)}{l.aberta ? ` (aberta em ${dataBR(l.abertaEm)})` : ""}{l.fornecedor ? ` · ${l.fornecedor}` : ""} {l.vencido && <b className="text-red-700">VENCIDO</b>} {l.status !== "UTIL" && <b className="text-amber-700">{l.status === "QUARENTENA" ? "QUARENTENA" : "DESCARTADO"}</b>}</span>
              <span className="flex items-center gap-3"><span className="font-semibold">{qtd(l.saldo, it.unit)}</span>
                {l.status === "UTIL" && !l.vencido && <button className="text-xs font-semibold text-vinho-500 underline" onClick={() => void abrirEmbalagem(l.id)}>abrir embalagem</button>}
                <Link className="text-xs font-semibold text-vinho-500 underline" href={`/estoque/etiquetas?item=${it.id}`}>etiqueta</Link></span>
            </p>
          ))}
        </section>
      )}

      <section className="card space-y-2">
        <h3 className="field-label">Códigos (barras, interno)</h3>
        {it.codes.map((c) => (
          <p key={c.id} className="flex items-center justify-between text-sm"><span className="font-mono">{c.code} <span className="font-sans text-xs text-carvao-500">{c.kind === "INTERNO" ? "interno" : c.kind.toLowerCase()}</span></span>{gestor && c.kind !== "INTERNO" && <button className="text-xs font-semibold text-red-700" onClick={() => void tirarCodigo(c.id)}>remover</button>}</p>
        ))}
        <div className="flex gap-2">
          <input className="field-input flex-1 font-mono" inputMode="numeric" placeholder="Adicionar outro código" value={novoCodigo} onChange={(e) => setNovoCodigo(e.target.value)} />
          <button type="button" className="btn-secondary px-3" onClick={() => setScan(true)}>📷</button>
          <button type="button" className="btn-secondary px-3" disabled={!novoCodigo.trim()} onClick={() => void addCodigo(novoCodigo.trim())}>Adicionar</button>
        </div>
        {msg && <p className="text-sm text-red-700">{msg}</p>}
      </section>

      {(f.embalagens.length > 0 || f.fornecedores.length > 0) && (
        <section className="card space-y-1 text-sm">
          {f.embalagens.length > 0 && <p><span className="field-label">Compra: </span>{f.embalagens.map((e) => `${e.name} (${qtd(e.quantity, it.unit)})`).join(" · ")}</p>}
          {f.fornecedores.map((s) => <p key={s.supplierId}>{s.preferido ? "★ " : ""}<b>{s.nome}</b> · prazo {s.prazoDias} dia(s){s.embalagem ? ` · ${s.embalagem}` : ""}{s.precoCents !== null ? ` · ${reais(s.precoCents)}/${UNIDADES[it.unit]}` : ""}</p>)}
        </section>
      )}

      <section className="card space-y-2">
        <h3 className="field-label">Histórico (quem, quando, por quê)</h3>
        {f.historico.length === 0 && <p className="text-sm text-carvao-500">Nenhum movimento ainda.</p>}
        <ul className="divide-y divide-carvao-100">
          {f.historico.map((h) => (
            <li key={h.id} className="flex items-start justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block font-semibold">{ROTULO_MOV[h.kind] ?? h.kind}{h.reason && h.reason !== "ESTORNO" ? ` · ${h.reason.replace(/_/g, " ").toLowerCase()}` : ""} {h.estornado && <span className="rounded bg-carvao-100 px-1.5 text-[11px] font-semibold text-carvao-700">ESTORNADO</span>}</span>
                <span className="block text-xs text-carvao-500">{dataBR(h.dataOperacional)} · registrado {horaBR(h.registradoEm)} por {h.usuario} · {h.local}{h.lote ? ` · lote ${h.lote}` : ""}{h.origin ? ` · ${h.origin}` : ""}{h.note ? ` · ${h.note}` : ""}</span>
              </span>
              <span className="text-right">
                <span className={`block font-bold ${Number(h.quantity) < 0 ? "text-red-700" : "text-green-700"}`}>{Number(h.quantity) > 0 ? "+" : ""}{qtd(h.quantity, it.unit)}</span>
                {gestor && !h.estornado && !h.ehEstorno && h.refType !== "PRODUCAO" && <button className="text-xs font-semibold text-vinho-500 underline" onClick={() => void estornar(h.id)}>estornar</button>}
              </span>
            </li>
          ))}
        </ul>
      </section>
      {scan && <Escaner onFechar={() => setScan(false)} onCodigo={(c) => { setScan(false); void addCodigo(c); }} />}
    </div>
  );
}
