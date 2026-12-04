"use client";

import { useEffect, useState } from "react";
import { rotuloMotivo } from "@/lib/comanda-campos";
import { TIPOS_ERRO } from "@/lib/delivery-labels";
import { formatBRL } from "@/lib/money";
import { ExportarBotoes } from "@/components/ExportarBotoes";
import { GraficoBarras } from "@/components/GraficoBarras";

type Motoboy = { id: string; fullName: string; nickname: string | null; active: boolean };
type Pedido = { id: string; hora: string; origem: "IFOOD" | "MANUAL"; numero: string | null; cliente: string | null; bairro: string | null; ifoodCents: number | null; lojaCents: number | null; provisoria: boolean; jaNoSite: boolean; status: "ATIVO" | "CANCELADO"; conferencia: string; motivos: string[]; evidenceId: string };
type Dia = {
  data: string; expediente: string; semFechamento: boolean; totalDiaCents: number; totalBaseCents: number; ajusteAdm: { deltaCents: number; finalCents: number; motivo: string; em: string } | null;
  rotas: { id: string; numero: number; saiu: string; voltou: string | null; pedidos: Pedido[] }[]; soltos: Pedido[];
  reentregas: { id: string; numero: string | null; cliente: string | null; papel: string; taxaCents: number; evidenceId: string }[];
  retornos: { id: string; numero: string | null; motivo: string; valorCents: number; evidenceId: string }[];
  extras: { id: string; pedido: string | null; motivo: string; valorCents: number; evidenceId: string | null }[];
  fechamento: { siteCount: number; siteCents: number; cartaoCents: number; informadoCents: number; divergenciaCents: number; motivo: string | null; dinheiroEntregueCents: number; siteEvidenceId: string | null; cartaoEvidenceId: string | null } | null;
  calculo: { ifoodCents: number; manualCents: number; reentregaCents: number; retornoCents: number; extrasCents: number; ajudaCombustivelCents: number };
};
type Rel = {
  motoboy: { id: string; nome: string }; de: string; ate: string; dias: Dia[];
  totais: { divergenciaCents: number; diasComDivergencia: number; entregas: number; ifoodCents: number; manualCents: number; siteQtd: number; siteCents: number; reentregaCents: number; retornoCents: number; extrasCents: number; ajudaCombustivelCents: number; diasTrabalhados: number; cartaoCents: number; ajusteAdmCents: number; totalCents: number };
  ocorrencias: Ocorrencia[]; entregasNoPeriodo: number;
  pagamentos: { id: string; tipo: string; forma: string; valorCents: number; de: string; ate: string; status: string; evidenceId: string }[] | null; pagoCents: number | null;
};
type Ocorrencia = { id: string; data: string; origem: string; numero: string | null; cliente: string | null; tipoErro: string; setor: string | null; envolvido: string | null; produtos: string[]; produtosCents: number; reentregaCents: number; retornoCents: number; outrasCents: number; prejuizoCents: number; motoboyReenvio: string; motoboyOriginal: string | null; evidenceId: string };
type Todos = { todos: true; de: string; ate: string; relatorios: Rel[]; totais: { totalCents: number } };
const TIPO_ERRO: Record<string, string> = TIPOS_ERRO;

const hojeISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const somaDias = (iso: string, n: number) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const br = (iso: string) => iso.split("-").reverse().join("/");
const hora = (d: string) => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const nome = (m: Motoboy) => m.nickname || m.fullName;
function atalho(k: "hoje" | "ontem" | "3dias" | "semana" | "mes") {
  const h = hojeISO();
  if (k === "hoje") return { de: h, ate: h };
  if (k === "ontem") return { de: somaDias(h, -1), ate: somaDias(h, -1) };
  if (k === "3dias") return { de: somaDias(h, -2), ate: h };
  if (k === "semana") return { de: somaDias(h, -((new Date(`${h}T00:00:00Z`).getUTCDay() + 6) % 7)), ate: h };
  return { de: `${h.slice(0, 8)}01`, ate: h };
}

function linha(p: Pedido) {
  return (
    <div key={p.id} className={`flex items-start justify-between gap-2 border-t border-carvao-100 py-1.5 first:border-0 ${p.status === "CANCELADO" ? "opacity-50 line-through" : ""}`}>
      <div>
        <p className="text-sm text-carvao-900">{hora(p.hora)} · {p.origem === "IFOOD" ? "iFood" : "Manual"}{p.numero && ` #${p.numero}`} · {p.cliente ?? "sem nome"}</p>
        <p className="text-xs text-carvao-500">{p.bairro}{p.ifoodCents != null && ` · iFood ${formatBRL(p.ifoodCents)}`}{p.jaNoSite && " · já no site próprio"}{p.conferencia === "PENDENTE" && " · a conferir"}</p>
        {p.motivos.filter((m) => m.startsWith("VALOR_DIVERGENTE")).map((m) => <p key={m} className="text-xs font-semibold text-vinho-500">⚠ {rotuloMotivo(m)}</p>)}
        <a href={`/api/delivery/evidence/${p.evidenceId}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-carvao-700 hover:underline">Ver nota</a>
      </div>
      <p className="shrink-0 text-sm font-semibold text-vinho-500">{p.lojaCents != null ? formatBRL(p.lojaCents) : "—"}{p.provisoria && "*"}</p>
    </div>
  );
}

/** Só a Administração: muda o TOTAL do motoboy naquele dia (fica registrado quem mudou, quando e por quê). */
function AjusteDoDia({ dia, motoboyId, onMudou }: { dia: Dia; motoboyId: string; onMudou: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [total, setTotal] = useState("");
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function salvar() {
    setSalvando(true); setMsg(null);
    const res = await fetch("/api/delivery/ajuste-total", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motoboyId, data: dia.data, total, motivo }) });
    setSalvando(false);
    const d = await res.json().catch(() => null);
    if (!res.ok) { setMsg(d?.message ?? "Não foi possível salvar."); return; }
    setAberto(false); setTotal(""); setMotivo(""); onMudou();
  }
  async function voltar() {
    if (!window.confirm("Voltar o total desse dia para o valor que o sistema calculou?")) return;
    setSalvando(true); setMsg(null);
    const res = await fetch("/api/delivery/ajuste-total", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motoboyId, data: dia.data, motivo: "Voltou ao valor calculado" }) });
    setSalvando(false);
    const d = await res.json().catch(() => null);
    if (!res.ok) { setMsg(d?.message ?? "Não foi possível voltar."); return; }
    onMudou();
  }

  return (
    <div className="border-t border-carvao-100 pt-2 text-sm">
      {dia.ajusteAdm && (
        <div className="mb-2 rounded-card bg-crosta-50 p-2 text-xs">
          <p className="font-semibold text-vinho-500">Valor ajustado pela Administração</p>
          <p className="flex justify-between"><span>O sistema calculou</span><span>{formatBRL(dia.totalBaseCents)}</span></p>
          <p className="flex justify-between"><span>Ajuste</span><span>{dia.ajusteAdm.deltaCents > 0 ? "+" : "−"}{formatBRL(Math.abs(dia.ajusteAdm.deltaCents))}</span></p>
          <p className="flex justify-between font-semibold"><span>Total do dia</span><span>{formatBRL(dia.totalDiaCents)}</span></p>
          <p className="text-carvao-500">Motivo: {dia.ajusteAdm.motivo}</p>
        </div>
      )}
      {!aberto ? (
        <div className="flex flex-wrap gap-3 text-xs font-semibold">
          <button type="button" onClick={() => { setAberto(true); setTotal((dia.totalDiaCents / 100).toFixed(2).replace(".", ",")); }} className="text-vinho-500 hover:underline">Mudar o total do dia</button>
          {dia.ajusteAdm && <button type="button" onClick={voltar} disabled={salvando} className="text-carvao-700 hover:underline">Voltar ao valor calculado</button>}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-carvao-500">Digite o total que esse motoboy deve receber neste dia. O que o sistema calculou continua guardado e aparece no relatório.</p>
          <div>
            <label className="field-label">Novo total do dia (R$)</label>
            <input className="field-input" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />
          </div>
          <div>
            <label className="field-label">Motivo (obrigatório)</label>
            <input className="field-input" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="ex.: combinado com o motoboy" />
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={salvar} disabled={salvando || !total.trim() || motivo.trim().length < 3} className="btn-primary flex-1 text-sm">{salvando ? "Salvando…" : "Salvar total"}</button>
            <button type="button" onClick={() => { setAberto(false); setMsg(null); }} className="btn-secondary text-sm">Cancelar</button>
          </div>
        </div>
      )}
      {msg && <p className="mt-1 text-xs text-vinho-500">{msg}</p>}
    </div>
  );
}

export default function RelatorioMotoboyPage() {
  const [motoboys, setMotoboys] = useState<Motoboy[]>([]);
  const [motoboyId, setMotoboyId] = useState("");
  const [de, setDe] = useState(hojeISO());
  const [ate, setAte] = useState(hojeISO());
  const [rel, setRel] = useState<Rel | null>(null);
  const [todos, setTodos] = useState<Todos | null>(null);
  const [podeAjustar, setPodeAjustar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);

  useEffect(() => {
    fetch("/api/delivery/motoboys").then((r) => r.json()).then((m: Motoboy[]) => setMotoboys(m));
    // Link vindo de Pagamentos: ?motoboyId=…&de=…&ate=…
    const q = new URLSearchParams(window.location.search);
    const id = q.get("motoboyId"), d1 = q.get("de"), d2 = q.get("ate");
    if (id) {
      setMotoboyId(id);
      if (d1 && d2) { setDe(d1); setAte(d2); }
      carregar(id, d1 && d2 ? d1 : de, d1 && d2 ? d2 : ate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function carregar(id = motoboyId, deX = de, ateX = ate) {
    if (!id) return;
    setCarregando(true); setErro(null);
    const res = await fetch(`/api/delivery/relatorio-motoboy?motoboyId=${id}&de=${deX}&ate=${ateX}`);
    setCarregando(false);
    const d = await res.json();
    if (!res.ok) { setRel(null); setTodos(null); setErro(d?.message ?? "Não foi possível carregar."); return; }
    setPodeAjustar(!!d.podeAjustar);
    if (d.todos) { setRel(null); setTodos(d); } else { setTodos(null); setRel(d); }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-vinho-500">Relatório do motoboy</h1>
        <p className="text-sm text-carvao-500">Tudo que o motoboy fez e foi lançado: entregas por rota, pedidos errados, retornos, site próprio e cartão.</p>
      </div>

      <div className="card space-y-2">
        <select className="field-input" value={motoboyId} onChange={(e) => { setMotoboyId(e.target.value); setRel(null); setTodos(null); if (e.target.value) carregar(e.target.value); }}>
          <option value="">Escolher motoboy…</option>
          <option value="todos">★ Todos os motoboys</option>
          {motoboys.map((m) => <option key={m.id} value={m.id}>{nome(m)}{!m.active ? " (inativo)" : ""}</option>)}
        </select>
        <div className="flex flex-wrap gap-2">
          {([["hoje", "Hoje"], ["ontem", "Ontem"], ["3dias", "Últimos 3 dias"], ["semana", "Esta semana"], ["mes", "Este mês"]] as const).map(([k, rot]) => (
            <button key={k} type="button" onClick={() => { const p = atalho(k); setDe(p.de); setAte(p.ate); carregar(motoboyId, p.de, p.ate); }} className="rounded-full border border-carvao-100 bg-white px-3 py-1 text-xs font-semibold text-carvao-700 hover:bg-crosta-100">{rot}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div><label className="field-label">De</label><input type="date" className="field-input" value={de} onChange={(e) => e.target.value && setDe(e.target.value)} /></div>
          <div><label className="field-label">Até</label><input type="date" className="field-input" value={ate} onChange={(e) => e.target.value && setAte(e.target.value)} /></div>
        </div>
        <button onClick={() => carregar()} disabled={!motoboyId || carregando} className="btn-primary w-full text-sm">{carregando ? "Carregando…" : "Ver relatório"}</button>
        {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      </div>

      {rel && <DetalheMotoboy rel={rel} exportar podeAjustar={podeAjustar} onMudou={() => carregar()} />}

      {todos && (
        <>
          <div className="card space-y-1 text-sm">
            <p className="font-display text-lg font-semibold text-vinho-500">Todos os motoboys · {br(todos.de)} a {br(todos.ate)}</p>
            {todos.relatorios.length === 0 && <p className="text-carvao-500">Nenhum motoboy teve atividade lançada nesse período.</p>}
            {todos.relatorios.map((r) => (
              <p key={r.motoboy.id} className="flex justify-between gap-2 border-t border-carvao-100 py-1 first:border-0">
                <span>{r.motoboy.nome} <span className="text-xs text-carvao-500">· {r.totais.entregas} entrega{r.totais.entregas === 1 ? "" : "s"} · {r.totais.diasTrabalhados} dia{r.totais.diasTrabalhados === 1 ? "" : "s"}</span></span>
                <span className="font-semibold text-carvao-900">{formatBRL(r.totais.totalCents)}</span>
              </p>
            ))}
            {todos.relatorios.length > 0 && (
              <p className="flex justify-between border-t border-carvao-100 pt-1 font-semibold text-vinho-500"><span>Total geral</span><span>{formatBRL(todos.totais.totalCents)}</span></p>
            )}
          </div>
          {todos.relatorios.length > 0 && (
            <>
              <ExportarBotoes params={{ relatorio: "motoboy", motoboyId: "todos", de: todos.de, ate: todos.ate }} rotulo="Enviar / baixar o relatório de todos (cada motoboy separado)" />
              <div className="card"><GraficoBarras titulo="Total por motoboy" barras={todos.relatorios.map((r) => ({ rotulo: r.motoboy.nome, centavos: r.totais.totalCents }))} /></div>
              <p className="text-xs text-carvao-500">Toque no nome para abrir o relatório completo de cada um.</p>
              {todos.relatorios.map((r) => (
                <details key={r.motoboy.id} className="rounded-card border border-carvao-100 bg-white">
                  <summary className="flex cursor-pointer items-center justify-between gap-2 p-3 font-display text-lg font-semibold text-vinho-500">
                    <span>{r.motoboy.nome}</span><span className="text-carvao-900">{formatBRL(r.totais.totalCents)}</span>
                  </summary>
                  <div className="space-y-4 p-3 pt-0"><DetalheMotoboy rel={r} podeAjustar={podeAjustar} onMudou={() => carregar()} /></div>
                </details>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Relatório completo de UM motoboy (usado sozinho e dentro de “Todos os motoboys”). */
function DetalheMotoboy({ rel, exportar = false, podeAjustar = false, onMudou = () => {} }: { rel: Rel; exportar?: boolean; podeAjustar?: boolean; onMudou?: () => void }) {
  return (
    <>
          <div className="card space-y-1 text-sm">
            <p className="font-display text-lg font-semibold text-vinho-500">{rel.motoboy.nome} · {br(rel.de)} a {br(rel.ate)}</p>
            <p className="flex justify-between"><span>Entregas lançadas</span><span className="font-semibold">{rel.totais.entregas}</span></p>
            <p className="flex justify-between"><span>iFood</span><span>{formatBRL(rel.totais.ifoodCents)}</span></p>
            <p className="flex justify-between"><span>Entregas manuais</span><span>{formatBRL(rel.totais.manualCents)}</span></p>
            <p className="flex justify-between"><span>Site próprio ({rel.totais.siteQtd})</span><span>{formatBRL(rel.totais.siteCents)}</span></p>
            <p className="flex justify-between"><span>Reentregas + retornos</span><span>{formatBRL(rel.totais.reentregaCents + rel.totais.retornoCents)}</span></p>
            <p className="flex justify-between"><span>Taxas extras</span><span>{formatBRL(rel.totais.extrasCents)}</span></p>
            <p className="flex justify-between"><span>Ajuda de combustível ({rel.totais.diasTrabalhados} dia{rel.totais.diasTrabalhados === 1 ? "" : "s"} x R$ 20,00)</span><span>{formatBRL(rel.totais.ajudaCombustivelCents)}</span></p>
            {rel.totais.ajusteAdmCents !== 0 && <p className="flex justify-between text-vinho-500"><span>Ajuste da Administração nos totais dos dias</span><span>{rel.totais.ajusteAdmCents > 0 ? "+" : "−"}{formatBRL(Math.abs(rel.totais.ajusteAdmCents))}</span></p>}
            <p className="flex justify-between border-t border-carvao-100 pt-1 font-semibold text-vinho-500"><span>Total que o motoboy fez</span><span>{formatBRL(rel.totais.totalCents)}</span></p>
            {rel.totais.diasComDivergencia > 0 && (
              <p className="rounded-card bg-crosta-50 p-2 text-xs font-semibold text-vinho-500">
                ⚠ Divergência no valor informado pelo motoboy: {formatBRL(Math.abs(rel.totais.divergenciaCents))} {rel.totais.divergenciaCents >= 0 ? "a mais" : "a menos"} no total, em {rel.totais.diasComDivergencia} dia{rel.totais.diasComDivergencia === 1 ? "" : "s"}.
              </p>
            )}
            <p className="flex justify-between text-xs text-carvao-500"><span>Passado no cartão (extratos)</span><span>{formatBRL(rel.totais.cartaoCents)}</span></p>
            {rel.pagoCents !== null && (
              <p className="flex justify-between text-xs text-carvao-700"><span>Já pago/adiantado (período)</span><span>{formatBRL(rel.pagoCents)}</span></p>
            )}
          </div>

          {exportar && <ExportarBotoes params={{ relatorio: "motoboy", motoboyId: rel.motoboy.id, de: rel.de, ate: rel.ate }} />}
          {rel.dias.length > 1 && (
            <div className="card"><GraficoBarras titulo="Total por dia" barras={rel.dias.map((d) => ({ rotulo: br(d.data), centavos: d.totalDiaCents }))} /></div>
          )}

          {rel.dias.length === 0 && <p className="text-sm text-carvao-500">Nenhuma atividade desse motoboy no período.</p>}
          {rel.dias.map((d) => (
            <div key={d.data} className="card space-y-2">
              <div className="flex items-center justify-between">
                <p className="font-display text-lg font-semibold text-vinho-500">{br(d.data)}</p>
                <p className="font-semibold text-carvao-900">{formatBRL(d.totalDiaCents)}</p>
              </div>
              {d.ajusteAdm && <p className="text-xs font-semibold text-vinho-500">✎ Total ajustado pela Administração (o sistema calculou {formatBRL(d.totalBaseCents)})</p>}
              {d.semFechamento && <p className="text-xs text-crosta-600">Esse dia ainda não tem o fechamento do motoboy (site próprio e extrato da maquininha não entraram na conta).</p>}
              {d.rotas.map((r) => (
                <div key={r.id} className="rounded-card bg-crosta-50 p-2">
                  <p className="text-xs font-semibold text-carvao-700">Rota {r.numero} · saiu {hora(r.saiu)}{r.voltou ? ` · voltou ${hora(r.voltou)}` : " · em rota"}</p>
                  {r.pedidos.map(linha)}
                </div>
              ))}
              {d.soltos.length > 0 && <div><p className="text-xs font-semibold text-carvao-500">Fora de rota</p>{d.soltos.map(linha)}</div>}
              {d.reentregas.length > 0 && (
                <div><p className="text-xs font-semibold text-carvao-500">Pedidos errados / retornos</p>
                  {d.reentregas.map((x) => (
                    <p key={x.id} className="flex justify-between text-sm"><span>{x.papel === "reenvio" ? "Reenvio" : "Retorno"}{x.numero && ` #${x.numero}`}{x.cliente && ` · ${x.cliente}`} <a href={`/api/delivery/evidence/${x.evidenceId}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-carvao-700 hover:underline">nota</a></span><span>{formatBRL(x.taxaCents)}</span></p>
                  ))}
                </div>
              )}
              {d.retornos.map((x) => <p key={x.id} className="flex justify-between text-sm"><span>Retorno{x.numero && ` #${x.numero}`} · {x.motivo}</span><span>{formatBRL(x.valorCents)}</span></p>)}
              {d.extras.map((x) => <p key={x.id} className="flex justify-between text-sm"><span>Taxa extra{x.pedido && ` (${x.pedido})`} · {x.motivo}</span><span>{formatBRL(x.valorCents)}</span></p>)}
              {d.fechamento && (
                <div className="border-t border-carvao-100 pt-2 text-sm">
                  <p className="flex justify-between"><span>Site próprio ({d.fechamento.siteCount})</span><span>{formatBRL(d.fechamento.siteCents)}</span></p>
                  {d.fechamento.cartaoCents > 0 && <p className="flex justify-between text-xs text-carvao-500"><span>Extrato da maquininha</span><span>{formatBRL(d.fechamento.cartaoCents)}</span></p>}
                  {d.calculo.ajudaCombustivelCents > 0 && <p className="flex justify-between text-xs text-carvao-500"><span>Ajuda de combustível</span><span>{formatBRL(d.calculo.ajudaCombustivelCents)}</span></p>}
                  <p className="flex justify-between"><span>{d.ajusteAdm ? "Total do dia (com o ajuste)" : "O sistema calculou"}</span><span>{formatBRL(d.totalDiaCents)}</span></p>
                  <p className="flex justify-between"><span>Motoboy informou</span><span>{formatBRL(d.fechamento.informadoCents)}</span></p>
                  {d.fechamento.divergenciaCents !== 0 && (
                    <p className="text-xs font-semibold text-vinho-500">⚠ Divergência no valor informado: {formatBRL(Math.abs(d.fechamento.divergenciaCents))} {d.fechamento.divergenciaCents > 0 ? "a mais" : "a menos"} do que o sistema calculou{d.fechamento.motivo ? ` — ${d.fechamento.motivo}` : ""}</p>
                  )}
                  <div className="flex gap-3 text-xs font-semibold">
                    {d.fechamento.siteEvidenceId && <a href={`/api/delivery/evidence/${d.fechamento.siteEvidenceId}`} target="_blank" rel="noreferrer" className="text-carvao-700 hover:underline">Ver relatório do site</a>}
                    {d.fechamento.cartaoEvidenceId && <a href={`/api/delivery/evidence/${d.fechamento.cartaoEvidenceId}`} target="_blank" rel="noreferrer" className="text-carvao-700 hover:underline">Ver extrato da maquininha</a>}
                  </div>
                </div>
              )}
              {podeAjustar && <AjusteDoDia dia={d} motoboyId={rel.motoboy.id} onMudou={onMudou} />}
              {!podeAjustar && d.ajusteAdm && <p className="border-t border-carvao-100 pt-2 text-xs text-carvao-500">Valor ajustado pela Administração: {formatBRL(d.totalDiaCents)} (o sistema calculou {formatBRL(d.totalBaseCents)}). Motivo: {d.ajusteAdm.motivo}</p>}
            </div>
          ))}
          <div className="card space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Ocorrências do período (pedido errado)</p>
            {rel.ocorrencias.length === 0 ? (
              <p className="text-sm text-carvao-700">Nenhum pedido errado registrado para {rel.motoboy.nome} neste período ({rel.entregasNoPeriodo} entregas lançadas no total).</p>
            ) : (
              <>
                <p className="text-sm text-carvao-700">
                  {rel.ocorrencias.length} pedido{rel.ocorrencias.length === 1 ? "" : "s"} errado{rel.ocorrencias.length === 1 ? "" : "s"} em que {rel.motoboy.nome} fez o reenvio ou voltou com o pedido. Prejuízo da loja:{" "}
                  <strong className="text-vinho-500">{formatBRL(rel.ocorrencias.reduce((a, x) => a + x.prejuizoCents, 0))}</strong>.
                </p>
                {rel.ocorrencias.map((x) => (
                  <div key={x.id} className="space-y-1 rounded-xl border border-carvao-100 p-3 text-sm">
                    <p className="flex justify-between font-semibold"><span>{br(x.data)} · {x.origem === "IFOOD" ? "iFood" : x.origem === "SITE_PROPRIO" ? "Site próprio" : "Manual"}{x.numero && ` #${x.numero}`}{x.cliente && ` · ${x.cliente}`}</span><span className="text-vinho-500">{formatBRL(x.prejuizoCents)}</span></p>
                    <p className="text-xs text-carvao-700">Erro: {TIPO_ERRO[x.tipoErro] ?? x.tipoErro}</p>
                    <p className="text-xs text-carvao-700">Quem errou: {x.envolvido ?? "não identificado"}{x.setor && ` (${x.setor})`}</p>
                    <p className="text-xs text-carvao-700">Cookies errados: {x.produtos.length > 0 ? x.produtos.join(", ") : "não informado"} ({formatBRL(x.produtosCents)} em preço de comanda)</p>
                    <p className="text-xs text-carvao-500">1ª entrega: {x.motoboyOriginal ?? "—"} · Reenvio: {x.motoboyReenvio} (taxa {formatBRL(x.reentregaCents)}){x.retornoCents > 0 && ` · retorno ${formatBRL(x.retornoCents)}`}{x.outrasCents > 0 && ` · outras despesas ${formatBRL(x.outrasCents)}`}</p>
                    <a href={`/api/delivery/evidence/${x.evidenceId}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-carvao-700 hover:underline">Ver foto da comanda reenviada</a>
                  </div>
                ))}
              </>
            )}
          </div>
          <p className="text-[11px] text-carvao-500">* valor provisório (bairro fora da tabela). Entregas riscadas foram canceladas e não entram na conta.</p>

          {rel.pagamentos && rel.pagamentos.length > 0 && (
            <div className="card space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Pagamentos no período</p>
              {rel.pagamentos.map((x) => (
                <p key={x.id} className={`flex justify-between text-sm ${x.status === "ESTORNADO" ? "line-through opacity-60" : ""}`}>
                  <span>{x.tipo === "PAGAMENTO" ? "Pagamento" : "Adiantamento"} · {x.forma === "PIX" ? "Pix" : "Dinheiro"} · {br(x.de)} a {br(x.ate)} <a href={`/api/delivery/evidence/${x.evidenceId}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-carvao-700 hover:underline">comprovante</a></span>
                  <span>{formatBRL(x.valorCents)}</span>
                </p>
              ))}
            </div>
          )}
    </>
  );
}
