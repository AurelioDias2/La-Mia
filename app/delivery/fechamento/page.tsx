"use client";

import { pedirTexto, confirmarAcao, avisar } from "@/lib/dialogo";
import { useEffect, useState } from "react";
import Link from "next/link";
import { PhotoCapture } from "@/components/PhotoCapture";
import { formatBRL, parseBRL } from "@/lib/money";
import { ExportarBotoes } from "@/components/ExportarBotoes";
import { AnexarExtrato } from "@/components/AnexarExtrato";
import { DecidirDivergencia, MudarTotalDoDia } from "@/components/DivergenciaAdm";
import { pedirCorrecaoSite } from "@/lib/pedir-correcao";

type Calculo = { ifoodCount: number; ifoodFeesCents: number; manualCount: number; manualFeesCents: number; reentregaCents: number; retornoCents: number; extrasCents: number; ajudaCombustivelCents: number; pendenciasQtd: number };
type Fechamento = {
  id: string; siteCount: number; siteFeesCents: number; calculatedCents: number; reportedCents: number; divergenceCents: number;
  divergenceReason: string | null; divergenceStatus: "NENHUMA" | "PENDENTE" | "APROVADA" | "MANTIDA" | "AJUSTADA"; divergenceDecisionNote: string | null; cashHandedCents: number; siteReportEvidenceId: string | null; cardTotalCents: number; cardReportEvidenceId: string | null; fuelAidCents: number;
};
type Conferencia = { estado: "CONFERE" | "DIFERENTE" | "NAO_LIDO" | "SEM_FOTO"; diferencaCents: number | null; diferencaEntregas: number | null; leitura: { entregas: number | null; totalCents: number | null } | null };
type Linha = { motoboyId: string; nome: string; calculo: Calculo; fechamento: Fechamento | null; conferenciaSite: Conferencia | null; correcaoSitePendente: boolean; ajusteAdm: { totalCents: number; baseCents: number; motivo: string } | null };
type DivergenciaPendente = { closingId: string; nome: string; data: string; calculadoCents: number; informadoCents: number; divergenciaCents: number; justificativa: string | null };
type Resumo = {
  shift: { id: string; status: "ABERTO" | "PENDENTE" | "FECHADO"; businessDate: string };
  ajudaCombustivelCents: number;
  motoboys: Linha[]; faltamFechar: string[];
  totais: { calculadoCents: number; informadoCents: number; divergenciaCents: number; dinheiroEntregueCents: number; cartaoCents: number; ajudaCombustivelCents: number };
  caixa: { esperadoCents: number; fechado: boolean; divergenciaCents: number | null };
  saidasExcepcionais: { qtd: number; totalCents: number };
  pendencias: { pedidos: number; ocorrencias: number };
  encerramento: { pendencias: string[]; encerradoEm: string | null; nota: string | null };
  valoresParaAnalisar: { id: string; numero: string | null; cliente: string | null; bairro: string | null; motoboy: string; pagoCents: number | null; tabelaCents: number | null; fotoIfoodCents: number | null; motivo: string; conferido: boolean; evidenceId: string }[];
  errosDoDia: { id: string; numero: string | null; cliente: string | null; motoboyReenvio: string; qtdCookies: number; quemErrou: string | null; taxaCents: number; prejuizoCents: number; evidenceId: string }[];
};

const VAZIO = { siteCount: "", siteFees: "", cardTotal: "", reported: "", divergenceReason: "", cashHanded: "", notes: "" };

export default function FechamentoPage() {
  const [dados, setDados] = useState<{ expediente: Resumo | null } | undefined>(undefined);
  const [pendentes, setPendentes] = useState<DivergenciaPendente[]>([]);
  const [nivel, setNivel] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | null>(null); // motoboyId em fechamento
  const [f, setF] = useState(VAZIO);
  const [fotoSite, setFotoSite] = useState<string | null>(null);
  const [fotoDinheiro, setFotoDinheiro] = useState<string | null>(null);
  const [fotoCartao, setFotoCartao] = useState<string | null>(null);
  const [semSite, setSemSite] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notaFim, setNotaFim] = useState("");
  const [confirmaFim, setConfirmaFim] = useState(false);
  const [erroFim, setErroFim] = useState<string | null>(null);

  async function load() {
    setDados(await fetch("/api/delivery/fechamento").then((r) => r.json()));
    fetch("/api/delivery/divergencias").then((r) => r.json()).then((d) => setPendentes(d.pendentes ?? [])).catch(() => {});
  }
  useEffect(() => {
    load();
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level));
  }, []);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  function abrir(id: string) {
    setAberto(id); setF(VAZIO); setFotoSite(null); setFotoDinheiro(null); setFotoCartao(null); setSemSite(false); setErro(null);
  }

  async function encerrar() {
    if (busy) return;
    setBusy(true); setErroFim(null);
    const res = await fetch("/api/delivery/expediente/encerrar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note: notaFim, confirmarPendencias: confirmaFim }) });
    setBusy(false);
    if (!res.ok) return setErroFim((await res.json().catch(() => null))?.message ?? "Não foi possível encerrar o dia.");
    load();
  }

  async function aprovarTodas() {
    if (busy || !(await confirmarAcao(`Aprovar todas as entregas de hoje que esperam conferência?\n\nIsso marca como conferidas as ${dados?.expediente?.pendencias.pedidos ?? ""} entregas pendentes, inclusive as de valor diferente da tabela. Fica registrado quem aprovou.`, { botao: "Aprovar todas" }))) return;
    setBusy(true);
    const res = await fetch("/api/delivery/pedidos/aprovar-todas", { method: "POST" });
    setBusy(false);
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível aprovar.");
    load();
  }

  async function alterarValor(orderId: string, atualCents: number | null, descricao: string) {
    const novo = await pedirTexto(`Entrega ${descricao}. Valor lançado: ${atualCents != null ? formatBRL(atualCents) : "sem valor"}.\n\nQual é o valor certo da entrega (R$)?`);
    if (!novo) return;
    const motivo = await pedirTexto("Motivo da mudança (opcional, ex: motoboy mostrou o valor na foto):", { opcional: true });
    if (motivo === null) return;
    const res = await fetch(`/api/delivery/pedidos/${orderId}/valor`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: novo, reason: motivo }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível alterar o valor.");
    load();
  }

  async function anular(fe: Fechamento) {
    const motivo = await pedirTexto("Anular esse fechamento? Ele continua guardado, e o dinheiro entregue (se houve) é estornado no caixa. Motivo:");
    if (!motivo) return;
    const res = await fetch(`/api/delivery/fechamento/${fe.id}/anular`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: motivo }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível anular.");
    load();
  }

  if (dados === undefined) return <p className="text-carvao-500">Carregando…</p>;
  const r = dados.expediente;
  if (!r) {
    return (
      <div className="card">
        <p className="font-semibold text-carvao-900">Não há expediente aberto hoje.</p>
        <Link href="/delivery/expediente/abrir" className="btn-primary mt-3 block text-center">Abrir expediente</Link>
      </div>
    );
  }

  const atual = r.motoboys.find((m) => m.motoboyId === aberto) ?? null;
  const siteFees = semSite ? 0 : parseBRL(f.siteFees || "0") ?? 0;
  const siteQtd = semSite ? 0 : Number(f.siteCount || 0);
  const reported = parseBRL(f.reported);
  const ajuda = atual && (atual.calculo.ajudaCombustivelCents > 0 || siteQtd > 0) ? r.ajudaCombustivelCents : 0; // ajuda de combustível: por dia trabalhado
  const calc = atual ? atual.calculo.ifoodFeesCents + atual.calculo.manualFeesCents + atual.calculo.reentregaCents + atual.calculo.retornoCents + atual.calculo.extrasCents + siteFees + ajuda : 0;
  const div = reported !== null ? reported - calc : 0;
  const cash = parseBRL(f.cashHanded || "0") ?? 0;
  const cartao = parseBRL(f.cardTotal || "0") ?? 0;
  const pronto =
    reported !== null && (div === 0 || f.divergenceReason.trim().length >= 5) &&
    (semSite ? siteQtd === 0 && siteFees === 0 : siteQtd > 0 && siteFees > 0 && !!fotoSite) && (cash === 0 || !!fotoDinheiro) && (cartao === 0 || !!fotoCartao);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !atual) return;
    setBusy(true); setErro(null);
    const res = await fetch("/api/delivery/fechamento", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        motoboyId: atual.motoboyId, siteCount: siteQtd, siteFees: semSite ? "" : f.siteFees, semEntregasSite: semSite, siteReportEvidenceId: siteQtd > 0 ? fotoSite : null, cardTotal: f.cardTotal, cardReportEvidenceId: cartao > 0 ? fotoCartao : null, reported: f.reported,
        divergenceReason: f.divergenceReason, cashHanded: f.cashHanded, cashEvidenceId: cash > 0 ? fotoDinheiro : null, notes: f.notes,
      }),
    });
    setBusy(false);
    if (!res.ok) return setErro((await res.json().catch(() => null))?.message ?? "Não foi possível salvar.");
    const criado = await res.json().catch(() => null);
    setAberto(null);
    load();
    // O sistema lê a foto do relatório do site e compara com o valor digitado (em segundo plano; aparece aqui quando terminar).
    if (criado?.id && fotoSite && siteQtd > 0) fetch(`/api/delivery/fechamento/${criado.id}/ler-relatorio`, { method: "POST" }).then(() => load()).catch(() => {});
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-semibold text-vinho-500">Fechamento do dia</h1>
        <p className="text-sm text-carvao-500">Feche cada motoboy: o sistema já soma iFood e entregas manuais; você informa o relatório do site próprio e o que o motoboy diz ter a receber.</p>
      </div>

      <div className="card space-y-1 text-sm">
        <p className="flex justify-between"><span>Calculado (motoboys fechados)</span><span className="font-semibold">{formatBRL(r.totais.calculadoCents)}</span></p>
        <p className="flex justify-between"><span>Informado pelos motoboys</span><span className="font-semibold">{formatBRL(r.totais.informadoCents)}</span></p>
        <p className="flex justify-between"><span>Divergência total</span><span className={`font-semibold ${r.totais.divergenciaCents !== 0 ? "text-vinho-500" : ""}`}>{formatBRL(r.totais.divergenciaCents)}</span></p>
        <p className="flex justify-between"><span>Passado no cartão (extratos)</span><span className="font-semibold">{formatBRL(r.totais.cartaoCents)}</span></p>
        <p className="flex justify-between"><span>Dinheiro entregue no fechamento</span><span className="font-semibold">{formatBRL(r.totais.dinheiroEntregueCents)}</span></p>
        <hr className="border-carvao-100" />
        <p className="flex justify-between"><span>Caixa esperado agora</span><span className="font-semibold">{formatBRL(r.caixa.esperadoCents)}</span></p>
        <p className="flex justify-between"><span>Caixa</span><span className="font-semibold">{r.caixa.fechado ? `Fechado${r.caixa.divergenciaCents ? ` (divergência ${formatBRL(r.caixa.divergenciaCents)})` : ""}` : "Aberto"} · <Link href="/delivery/caixa" className="text-vinho-500 hover:underline">ver caixa</Link></span></p>
        {r.saidasExcepcionais.qtd > 0 && (
          <p className="flex justify-between text-vinho-500"><span>Saídas que não são troco</span><span className="font-semibold">{r.saidasExcepcionais.qtd} · {formatBRL(r.saidasExcepcionais.totalCents)}</span></p>
        )}
        {(r.pendencias.pedidos > 0 || r.pendencias.ocorrencias > 0) && (
          <p className="text-xs text-vinho-500">Aguardando conferência da Administração: {r.pendencias.pedidos} entrega(s) e {r.pendencias.ocorrencias} ocorrência(s).</p>
        )}
        {r.faltamFechar.length > 0 && <p className="text-xs text-carvao-700">Falta fechar: {r.faltamFechar.join(", ")}.</p>}
        {r.faltamFechar.length === 0 && r.motoboys.length > 0 && <p className="text-xs font-semibold text-oliva-500">Todos os motoboys do dia foram fechados.</p>}
      </div>

      {nivel === "ADMIN" && r.pendencias.pedidos > 0 && (
        <div className="card space-y-1">
          <p className="text-sm text-carvao-700">{r.pendencias.pedidos} entrega(s) esperam a sua conferência. Se os valores e as fotos estão certos, aprove tudo de uma vez.</p>
          <button onClick={aprovarTodas} disabled={busy} className="btn-primary w-full text-sm">Aprovar todas as entregas ({r.pendencias.pedidos})</button>
          <p className="text-[11px] text-carvao-500">Para mudar o valor de uma entrega, use “Alterar valor” (aqui embaixo ou em Entregas). Entregas com valor diferente da tabela estão listadas abaixo.</p>
        </div>
      )}

      {r.valoresParaAnalisar.length > 0 && (
        <div className="card space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Valores para analisar ao fechar o caixa</p>
          <p className="text-[11px] text-carvao-500">Bairro fora da tabela ou valor diferente do da tabela. O valor da foto do iFood é menor que o pago ao motoboy e só fica guardado.</p>
          {r.valoresParaAnalisar.map((v) => (
            <div key={v.id} className="border-t border-carvao-100 pt-2 first:border-0 first:pt-0">
              <p className="text-sm font-semibold text-carvao-900">{v.numero ? `#${v.numero} · ` : ""}{v.cliente ?? "sem nome"} · {v.bairro}</p>
              <p className="text-xs text-carvao-500">{v.motoboy} · pago {v.pagoCents != null ? formatBRL(v.pagoCents) : "—"} · tabela {v.tabelaCents != null ? formatBRL(v.tabelaCents) : "não tem"}{v.fotoIfoodCents != null ? ` · foto do iFood ${formatBRL(v.fotoIfoodCents)}` : ""}</p>
              <p className={`text-xs font-semibold ${v.conferido ? "text-oliva-500" : "text-vinho-500"}`}>{v.motivo}{v.conferido ? " — conferido" : ""} · <a href={`/api/delivery/evidence/${v.evidenceId}`} target="_blank" rel="noreferrer" className="underline">ver foto</a></p>
              {nivel === "ADMIN" && <button onClick={() => alterarValor(v.id, v.pagoCents, `${v.numero ? `#${v.numero} · ` : ""}${v.cliente ?? "sem nome"}`)} className="text-xs font-semibold text-vinho-500 hover:underline">Alterar valor</button>}
            </div>
          ))}
        </div>
      )}

      {r.errosDoDia.length > 0 && (
        <div className="card space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Pedidos errados do dia · prejuízo {formatBRL(r.errosDoDia.reduce((a, e) => a + e.prejuizoCents, 0))}</p>
          {r.errosDoDia.map((e) => (
            <div key={e.id} className="border-t border-carvao-100 pt-2 first:border-0 first:pt-0">
              <p className="text-sm font-semibold text-carvao-900">{e.numero ? `#${e.numero} · ` : ""}{e.cliente ?? "sem nome"} · {formatBRL(e.prejuizoCents)}</p>
              <p className="text-xs text-carvao-500">{e.qtdCookies} cookie(s) · reenvio: {e.motoboyReenvio} · taxa {formatBRL(e.taxaCents)} · quem errou: {e.quemErrou ?? "não identificado"} · <a href={`/api/delivery/evidence/${e.evidenceId}`} target="_blank" rel="noreferrer" className="underline">ver nota</a></p>
            </div>
          ))}
        </div>
      )}

      {nivel === "ADMIN" && pendentes.filter((p) => !r.motoboys.some((m) => m.fechamento?.id === p.closingId)).length > 0 && (
        <div className="card space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Divergências de outros dias esperando você</p>
          {pendentes.filter((p) => !r.motoboys.some((m) => m.fechamento?.id === p.closingId)).map((p) => (
            <div key={p.closingId} className="space-y-1">
              <p className="text-sm font-semibold text-carvao-900">{p.nome} · {p.data.split("-").reverse().join("/")}</p>
              <DecidirDivergencia closingId={p.closingId} nome={p.nome} calculadoCents={p.calculadoCents} informadoCents={p.informadoCents} justificativa={p.justificativa} onDone={load} />
            </div>
          ))}
        </div>
      )}

      <ExportarBotoes params={{ relatorio: "dia" }} rotulo="Enviar / baixar o resumo completo do dia" />

      {r.motoboys.length === 0 && <p className="text-sm text-carvao-500">Nenhum motoboy no expediente de hoje.</p>}

      {r.motoboys.map((m) => (
        <div key={m.motoboyId} className="card space-y-2">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-carvao-900">{m.nome}</p>
            {m.fechamento ? <span className="rounded-full bg-oliva-500/10 px-2 py-0.5 text-[11px] font-semibold text-oliva-500">Fechado</span> : <span className="rounded-full bg-crosta-100 px-2 py-0.5 text-[11px] font-semibold text-carvao-700">Em aberto</span>}
          </div>
          <div className="space-y-0.5 text-xs text-carvao-700">
            <p className="flex justify-between"><span>iFood ({m.calculo.ifoodCount})</span><span>{formatBRL(m.calculo.ifoodFeesCents)}</span></p>
            <p className="flex justify-between"><span>Entregas manuais ({m.calculo.manualCount})</span><span>{formatBRL(m.calculo.manualFeesCents)}</span></p>
            <p className="flex justify-between"><span>Reentregas</span><span>{formatBRL(m.calculo.reentregaCents)}</span></p>
            <p className="flex justify-between"><span>Retornos</span><span>{formatBRL(m.calculo.retornoCents)}</span></p>
            <p className="flex justify-between"><span>Taxas extras</span><span>{formatBRL(m.calculo.extrasCents)}</span></p>
            {m.fechamento && <p className="flex justify-between"><span>Site próprio ({m.fechamento.siteCount})</span><span>{formatBRL(m.fechamento.siteFeesCents)}</span></p>}
            {(m.fechamento ? m.fechamento.fuelAidCents : m.calculo.ajudaCombustivelCents) > 0 && <p className="flex justify-between"><span>Ajuda de combustível</span><span>{formatBRL(m.fechamento ? m.fechamento.fuelAidCents : m.calculo.ajudaCombustivelCents)}</span></p>}
          </div>
          {m.calculo.pendenciasQtd > 0 && <p className="text-xs text-vinho-500">{m.calculo.pendenciasQtd} entrega(s) desse motoboy aguardam conferência.</p>}

          {m.fechamento ? (
            <div className="space-y-0.5 border-t border-carvao-100 pt-2 text-sm">
              <p className="flex justify-between"><span>Total calculado</span><span className="font-semibold">{formatBRL(m.fechamento.calculatedCents)}</span></p>
              <p className="flex justify-between"><span>Motoboy informou</span><span className="font-semibold">{formatBRL(m.fechamento.reportedCents)}</span></p>
              {m.fechamento.divergenceCents !== 0 && (
                <div className="space-y-1">
                  <p className="text-xs text-vinho-500">Divergência de {formatBRL(m.fechamento.divergenceCents)}: {m.fechamento.divergenceReason}</p>
                  {m.fechamento.divergenceStatus === "PENDENTE" && nivel !== "ADMIN" && <p className="rounded-card bg-crosta-100 p-2 text-xs font-semibold text-carvao-700">Aguardando a Administração aprovar ou ajustar o valor. Até lá vale o valor do sistema.</p>}
                  {m.fechamento.divergenceStatus === "PENDENTE" && nivel === "ADMIN" && <DecidirDivergencia closingId={m.fechamento.id} nome={m.nome} calculadoCents={m.fechamento.calculatedCents} informadoCents={m.fechamento.reportedCents} justificativa={m.fechamento.divergenceReason} onDone={load} />}
                  {m.fechamento.divergenceStatus === "APROVADA" && <p className="text-xs font-semibold text-oliva-500">✓ A Administração aprovou o valor do motoboy.{m.fechamento.divergenceDecisionNote ? ` “${m.fechamento.divergenceDecisionNote}”` : ""}</p>}
                  {m.fechamento.divergenceStatus === "MANTIDA" && <p className="text-xs font-semibold text-oliva-500">✓ A Administração manteve o valor do sistema.{m.fechamento.divergenceDecisionNote ? ` “${m.fechamento.divergenceDecisionNote}”` : ""}</p>}
                  {m.fechamento.divergenceStatus === "AJUSTADA" && <p className="text-xs font-semibold text-oliva-500">✓ A Administração definiu outro valor.{m.fechamento.divergenceDecisionNote ? ` “${m.fechamento.divergenceDecisionNote}”` : ""}</p>}
                </div>
              )}
              {m.ajusteAdm && <p className="text-xs text-carvao-700">Total do dia ajustado pela Administração: <strong>{formatBRL(m.ajusteAdm.totalCents)}</strong> (o sistema calculou {formatBRL(m.ajusteAdm.baseCents)}). Motivo: {m.ajusteAdm.motivo}</p>}
              {m.conferenciaSite?.estado === "CONFERE" && <p className="text-xs font-semibold text-oliva-500">✓ O valor do site confere com a foto do relatório.</p>}
              {m.conferenciaSite?.estado === "NAO_LIDO" && <p className="text-xs text-carvao-500">O sistema ainda não conseguiu ler a foto do relatório do site.</p>}
              {m.conferenciaSite?.estado === "DIFERENTE" && m.conferenciaSite.leitura && (
                <div className="space-y-1 rounded-card border border-vinho-500/40 bg-vinho-50 p-2 text-xs">
                  <p className="font-semibold text-vinho-500">⚠ Valor divergente da foto</p>
                  <p className="text-carvao-700">Digitado: {formatBRL(m.fechamento.siteFeesCents)} ({m.fechamento.siteCount} entregas). A foto mostra: {m.conferenciaSite.leitura.totalCents != null ? formatBRL(m.conferenciaSite.leitura.totalCents) : "—"}{m.conferenciaSite.leitura.entregas != null && ` (${m.conferenciaSite.leitura.entregas} entregas)`}.</p>
                  <p className="font-semibold text-carvao-900">Valor correto para o motoboy, segundo a foto: {m.conferenciaSite.leitura.totalCents != null ? formatBRL(m.conferenciaSite.leitura.totalCents) : "—"}</p>
                  {m.correcaoSitePendente ? (
                    <p className="text-carvao-500">Pedido de correção enviado — aguardando a Administração.</p>
                  ) : (
                    <button type="button" onClick={async () => { if (await pedirCorrecaoSite({ closingId: m.fechamento!.id, nome: m.nome, digitadoCents: m.fechamento!.siteFeesCents, digitadoQtd: m.fechamento!.siteCount, sugeridoCents: m.conferenciaSite!.leitura!.totalCents, sugeridoQtd: m.conferenciaSite!.leitura!.entregas })) load(); }} className="btn-primary px-3 py-1 text-xs">Pedir correção do valor</button>
                  )}
                </div>
              )}
              {m.fechamento.cardTotalCents > 0 && <p className="text-xs text-carvao-500">Extrato da maquininha: {formatBRL(m.fechamento.cardTotalCents)} no cartão.</p>}
              {m.fechamento.cashHandedCents > 0 && <p className="text-xs text-carvao-500">Entregou {formatBRL(m.fechamento.cashHandedCents)} em dinheiro (já lançado no caixa).</p>}
              <div className="flex gap-3 text-xs font-semibold">
                {m.fechamento.siteReportEvidenceId && <a href={`/api/delivery/evidence/${m.fechamento.siteReportEvidenceId}`} target="_blank" rel="noreferrer" className="text-carvao-700 hover:underline">Ver relatório do site</a>}
                {m.fechamento.cardReportEvidenceId && <a href={`/api/delivery/evidence/${m.fechamento.cardReportEvidenceId}`} target="_blank" rel="noreferrer" className="text-carvao-700 hover:underline">Ver extrato da maquininha</a>}
                {nivel === "ADMIN" && !r.caixa.fechado && <button onClick={() => anular(m.fechamento!)} className="text-vinho-500 hover:underline">Anular fechamento</button>}
              </div>
              {(nivel === "ADMIN" || !m.fechamento.cardReportEvidenceId) && <AnexarExtrato closingId={m.fechamento.id} nome={m.nome} cartaoCents={m.fechamento.cardTotalCents} temExtrato={!!m.fechamento.cardReportEvidenceId} onDone={load} />}
              {nivel === "ADMIN" && <MudarTotalDoDia data={String(r.shift.businessDate).slice(0, 10)} motoboyId={m.motoboyId} nome={m.nome} totalAtualCents={m.ajusteAdm ? m.ajusteAdm.totalCents : m.fechamento.calculatedCents} ajustado={!!m.ajusteAdm} onDone={load} />}
            </div>
          ) : (
            !r.caixa.fechado && r.shift.status === "ABERTO" && aberto !== m.motoboyId && <button onClick={() => abrir(m.motoboyId)} className="btn-secondary w-full text-sm">Fechar {m.nome}</button>
          )}

          {atual?.motoboyId === m.motoboyId && !m.fechamento && (
            <form onSubmit={salvar} className="space-y-3 border-t border-carvao-100 pt-3">
              <p className="text-sm font-semibold text-carvao-900">Quanto o motoboy fez de entregas no site próprio (consumer)?</p>
              {!semSite && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div><label className="field-label">Quantas entregas</label><input className="field-input" inputMode="numeric" value={f.siteCount} onChange={set("siteCount")} placeholder="Ex: 10" /></div>
                    <div><label className="field-label">Valor total (R$)</label><input className="field-input" inputMode="decimal" value={f.siteFees} onChange={set("siteFees")} placeholder="Ex: 123,00" /></div>
                  </div>
                  <PhotoCapture kind="RELATORIO_SITE" label="Foto do relatório do site onde aparece o valor (obrigatória)" onChange={setFotoSite} />
                </>
              )}
              <label className="flex items-center gap-2 text-xs text-carvao-700"><input type="checkbox" checked={semSite} onChange={(e) => setSemSite(e.target.checked)} /> O motoboy não fez nenhuma entrega do site próprio hoje</label>

              <p className="text-sm font-semibold text-carvao-900">Extrato da maquininha</p>
              <div>
                <label className="field-label">Quanto o motoboy passou no cartão (R$)</label>
                <input className="field-input" inputMode="decimal" value={f.cardTotal} onChange={set("cardTotal")} placeholder="0,00" />
                <p className="mt-1 text-xs text-carvao-500">Digite o total que aparece no extrato da maquininha. Se não passou nada, deixe vazio.</p>
              </div>
              {cartao > 0 && <PhotoCapture kind="EXTRATO_MAQUININHA" label="Foto ou print da maquininha (obrigatório) — se o motoboy mandou pelo WhatsApp, anexe da galeria" onChange={setFotoCartao} />}

              <div className="rounded-card bg-crosta-50 p-2 text-sm">
                <p className="flex justify-between text-xs text-carvao-700"><span>Site próprio (digitado agora)</span><span>{formatBRL(siteFees)}</span></p>
                <p className="flex justify-between text-xs text-carvao-700"><span>+ iFood ({atual?.calculo.ifoodCount ?? 0}) e entregas manuais ({atual?.calculo.manualCount ?? 0})</span><span>{formatBRL((atual?.calculo.ifoodFeesCents ?? 0) + (atual?.calculo.manualFeesCents ?? 0))}</span></p>
                <p className="flex justify-between text-xs text-carvao-700"><span>+ reenvios, retornos e taxas extras (lançados à mão)</span><span>{formatBRL((atual?.calculo.reentregaCents ?? 0) + (atual?.calculo.retornoCents ?? 0) + (atual?.calculo.extrasCents ?? 0))}</span></p>
                <p className="flex justify-between text-xs text-carvao-700"><span>+ ajuda de combustível</span><span>{formatBRL(ajuda)}</span></p>
                <p className="mt-1 flex justify-between border-t border-carvao-100 pt-1"><span className="font-semibold">Total que o motoboy fez</span><span className="font-semibold">{formatBRL(calc)}</span></p>
              </div>
              <div>
                <label className="field-label">Quanto o motoboy diz ter a receber (R$)</label>
                <input className="field-input" inputMode="decimal" value={f.reported} onChange={set("reported")} required />
              </div>
              {reported !== null && div !== 0 && (
                <div className="space-y-2 rounded-card border-2 border-vinho-500 bg-vinho-50 p-3">
                  <p className="text-sm font-bold text-vinho-500">⚠ Valor divergente do sistema</p>
                  <p className="text-sm text-carvao-900">O sistema calculou <strong>{formatBRL(calc)}</strong> e o motoboy diz <strong>{formatBRL(reported)}</strong>: {div > 0 ? `ele diz ${formatBRL(div)} a mais.` : `ele diz ${formatBRL(-div)} a menos.`}</p>
                  <label className="field-label">Justifique a diferença (o que o motoboy explicou)</label>
                  <textarea className="field-input" rows={2} value={f.divergenceReason} onChange={set("divergenceReason")} />
                  <p className="text-xs text-carvao-700">Ao confirmar, essa divergência vai para a Administração aprovar. Até lá, vale o valor do sistema.</p>
                </div>
              )}

              <div>
                <label className="field-label">Dinheiro que o motoboy entregou agora (R$, se houver)</label>
                <input className="field-input" inputMode="decimal" value={f.cashHanded} onChange={set("cashHanded")} placeholder="0,00" />
                <p className="mt-1 text-xs text-carvao-500">Entra no caixa sozinho como “Dinheiro entregue por motoboy”. Entregas feitas durante o dia já lançadas no caixa não entram aqui de novo.</p>
              </div>
              {cash > 0 && <PhotoCapture kind="CAIXA_MOVIMENTO" label="Foto do dinheiro entregue (obrigatória)" onChange={setFotoDinheiro} />}

              {erro && <p className="text-sm text-vinho-500">{erro}</p>}
              <div className="flex gap-2">
                <button type="submit" disabled={busy || !pronto} className="btn-primary flex-1">{busy ? "Salvando…" : "Confirmar fechamento"}</button>
                <button type="button" onClick={() => setAberto(null)} className="btn-secondary flex-1">Cancelar</button>
              </div>
            </form>
          )}
        </div>
      ))}

      {r.shift.status !== "ABERTO" ? (
        <div className="card space-y-1">
          <p className="font-display text-lg font-semibold text-vinho-500">{r.shift.status === "FECHADO" ? "Dia encerrado e enviado" : "Dia enviado com pendências"}</p>
          <p className="text-sm text-carvao-700">Encerrado às {r.encerramento.encerradoEm ? new Date(r.encerramento.encerradoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : "—"}. Amanhã é só abrir o expediente e o caixa de novo.</p>
          {r.encerramento.nota && <p className="text-xs text-carvao-500">“{r.encerramento.nota}”</p>}
        </div>
      ) : (
        <div className="card space-y-2">
          <p className="font-display text-lg font-semibold text-vinho-500">Encerrar e enviar o dia</p>
          <ul className="space-y-1 text-sm">
            <li className={r.caixa.fechado ? "text-oliva-500" : "text-vinho-500"}>{r.caixa.fechado ? "✓ Caixa fechado" : "✗ Falta fechar o caixa (conte o dinheiro e mande a foto)"}{!r.caixa.fechado && <> · <Link href="/delivery/caixa" className="font-semibold underline">ir ao caixa</Link></>}</li>
            {r.encerramento.pendencias.length === 0 ? <li className="text-oliva-500">✓ Motoboys fechados e maquininhas devolvidas</li> : r.encerramento.pendencias.map((p) => <li key={p} className="text-vinho-500">✗ {p}</li>)}
          </ul>
          {r.caixa.fechado && r.encerramento.pendencias.length > 0 && (
            <div className="space-y-1">
              <label className="field-label">Se vai encerrar mesmo assim, explique o motivo</label>
              <textarea className="field-input" rows={2} value={notaFim} onChange={(e) => setNotaFim(e.target.value)} />
              <label className="flex items-center gap-2 text-xs text-carvao-700"><input type="checkbox" checked={confirmaFim} onChange={(e) => setConfirmaFim(e.target.checked)} /> Sei que está faltando coisa e quero encerrar mesmo assim</label>
            </div>
          )}
          {erroFim && <p className="text-sm text-vinho-500">{erroFim}</p>}
          <button onClick={encerrar} disabled={busy || !r.caixa.fechado || (r.encerramento.pendencias.length > 0 && (!confirmaFim || notaFim.trim().length < 5))} className="btn-primary w-full">{busy ? "Enviando…" : "Encerrar e enviar o dia"}</button>
          <p className="text-[11px] text-carvao-500">Depois de encerrado, o dia não recebe mais lançamentos (só a Administração reabre). Os pedidos de correção continuam valendo.</p>
        </div>
      )}
    </div>
  );
}
