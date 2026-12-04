"use client";

import { pedirTexto, avisar } from "@/lib/dialogo";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatBRL } from "@/lib/money";
import { HUMOR_CLIENTE, ORIGENS_PEDIDO, RESOLUCAO_RECLAMACAO, TIPOS_RECLAMACAO } from "@/lib/delivery-labels";
import { GerenciarDia } from "@/components/GerenciarDia";

type Reenvio = {
  id: string; hora: string; novo: boolean; conferido: boolean; rapido: boolean; origem: string; numero: string | null; cliente: string | null; pedidoOriginalNoSite: boolean;
  motoboyReenvio: string | null; motoboyOriginal: string | null; qtdCookies: number; quemErrou: string | null; setor: string | null;
  taxaDigitadaCents: number; taxaLidaCents: number | null; readStatus: string | null; diferencaCents: number | null; prejuizoCents: number; estimado: boolean;
  motivos: string[]; ajuste: string | null; evidenceId: string;
};
type Motoboy = {
  ajusteAdmCents?: number; ajusteAdmMotivo?: string | null;
  motoboyId: string; nome: string; fechado: boolean; consumerQtd: number; consumerCents: number; ifoodCents: number; ifoodQtd: number; reenviosCents: number; retornosCents: number; extrasCents: number; ajudaCombustivelCents: number; totalCents: number;
  informadoCents: number | null; divergenciaCents: number | null; motivo: string | null; cartaoCents: number; dinheiroEntregueCents: number; fotoConsumer: string | null; fotoExtrato: string | null; fotoDinheiro: string | null;
};
type Caixa = { aberturaCents: number; fotoAbertura: string; esperadoCents: number; fechado: boolean; contadoCents: number | null; divergenciaCents: number | null; motivo: string | null; fotoFechamento: string | null };
type Item = { id: string; titulo: string; estado: string; detalhe?: string; href?: string; acao?: string };
type Rec = { id: string; hora: string; tipo: string; descricao: string; cliente: string | null; pedido: string | null; evidenceId: string; resolucao: string | null; humor: string | null; observacao: string | null; respondida: boolean };
type Valor = { id: string; numero: string | null; cliente: string | null; bairro: string | null; motoboy: string; pagoCents: number | null; tabelaCents: number | null; fotoIfoodCents: number | null; motivo: string; conferido: boolean; evidenceId: string };
type Dados = { data: string; reclamacoes: Rec[]; valores: Valor[]; expediente: { id: string; status: "ABERTO" | "PENDENTE" | "FECHADO" } | null; reenvios: Reenvio[]; motoboys: Motoboy[]; caixa: Caixa | null; maquininhasPendentes: string[]; pendencias: Item[] } | null;

const hora = (d: string) => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const foto = (id: string | null, rotulo: string) => id && <a href={`/api/delivery/evidence/${id}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-carvao-700 hover:underline">{rotulo}</a>;

export default function OperacaoPage() {
  const [d, setD] = useState<Dados | undefined>(undefined);
  const [aberto, setAberto] = useState<string | null>(null);
  const [negado, setNegado] = useState(false);

  async function load() {
    const res = await fetch("/api/delivery/operacao");
    if (res.status === 403) { setNegado(true); return; }
    setD(res.ok ? await res.json() : null);
  }
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);

  async function abrir(r: Reenvio) {
    const novo = aberto === r.id ? null : r.id;
    setAberto(novo);
    if (novo && r.novo) { await fetch(`/api/delivery/reenvios/${r.id}/visto`, { method: "POST" }); load(); }
  }
  async function conferido(r: Reenvio) {
    const nota = await pedirTexto("Conferi a foto e os valores. Observação (opcional):", { opcional: true });
    if (nota === null) return;
    const res = await fetch(`/api/delivery/reenvios/${r.id}/aprovar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note: nota }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível marcar.");
    load();
  }
  async function ajuste(r: Reenvio) {
    const message = await pedirTexto("O que precisa ser ajustado? (a equipe vai ver essa mensagem)");
    if (!message) return;
    const res = await fetch(`/api/delivery/reenvios/${r.id}/ajuste`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível pedir o ajuste.");
    load();
  }

  if (negado) return <div className="card"><p className="text-sm text-carvao-700">A operação de hoje é da Administração.</p></div>;
  if (d === undefined) return <p className="text-carvao-500">Carregando…</p>;
  if (d === null) return <p className="text-sm text-vinho-500">Não foi possível carregar.</p>;

  const novos = d.reenvios.filter((r) => r.novo).length;
  const aConferir = d.reenvios.filter((r) => !r.conferido).length;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-vinho-500">Operação de hoje</h1>
        <p className="text-sm text-carvao-500">{d.data.split("-").reverse().join("/")} · {d.expediente ? (d.expediente.status === "ABERTO" ? "dia em andamento" : d.expediente.status === "FECHADO" ? "dia encerrado" : "dia encerrado com pendências") : "expediente não aberto"}. Atualiza sozinho.</p>
      </div>

      {!d.expediente && <div className="card"><p className="text-sm">O expediente de hoje ainda não foi aberto.</p><Link href="/delivery/expediente/abrir" className="btn-primary mt-2 block text-center">Abrir expediente</Link></div>}

      {d.expediente && <GerenciarDia shift={d.expediente} nivel="ADMIN" onChange={load} />}

      <div className="card space-y-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">No topo: o que pede você</p>
        <p className={`text-sm font-semibold ${novos > 0 ? "text-vinho-500" : "text-carvao-700"}`}>{novos > 0 ? `${novos} reenvio(s) novo(s) — ainda não vistos` : "Nenhum reenvio novo"}</p>
        {d.pendencias.length === 0 && <p className="text-sm text-oliva-500">Nenhuma outra pendência.</p>}
        {d.pendencias.map((p) => (
          <div key={p.id} className="flex items-start justify-between gap-2 border-t border-carvao-100 pt-1">
            <div><p className="text-sm font-semibold text-carvao-900">{p.titulo}</p>{p.detalhe && <p className="text-xs text-carvao-500">{p.detalhe}</p>}</div>
            {p.href && p.acao && <Link href={p.href} className="shrink-0 rounded-full border border-vinho-500 px-3 py-1 text-xs font-semibold text-vinho-500">{p.acao}</Link>}
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Reenvios de hoje ({d.reenvios.length}) · {aConferir} a conferir</p>
        {d.reenvios.length === 0 && <p className="text-sm text-carvao-500">Nenhum reenvio hoje.</p>}
        {d.reenvios.map((r) => (
          <div key={r.id} className={`card ${r.novo ? "border-vinho-500" : ""}`}>
            <button type="button" onClick={() => abrir(r)} className="flex w-full items-start justify-between gap-2 text-left">
              <div>
                <p className="text-sm font-semibold text-carvao-900">
                  {r.novo && <span className="mr-1 rounded-full bg-vinho-500 px-2 py-0.5 text-[10px] font-semibold text-white">NOVO</span>}
                  {hora(r.hora)} · {(ORIGENS_PEDIDO as Record<string, string>)[r.origem] ?? r.origem}{r.numero && ` #${r.numero}`}{r.cliente && ` · ${r.cliente}`}
                </p>
                <p className="text-xs text-carvao-500">{r.qtdCookies} cookie(s) errado(s) · reenvio: {r.motoboyReenvio} · {r.conferido ? "conferido" : "a conferir"}</p>
              </div>
              <p className="shrink-0 font-display text-base font-semibold text-vinho-500">{formatBRL(r.prejuizoCents)}</p>
            </button>

            {aberto === r.id && (
              <div className="mt-3 space-y-3 border-t border-carvao-100 pt-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <a href={`/api/delivery/evidence/${r.evidenceId}`} target="_blank" rel="noreferrer"><img src={`/api/delivery/evidence/${r.evidenceId}`} alt="Comanda reimpressa" className="max-h-80 w-full rounded-card border border-carvao-100 object-contain" /></a>
                <div className="space-y-0.5 text-sm">
                  <p className="flex justify-between"><span>Pedido original</span><span>{r.numero ? `#${r.numero}` : "sem número"}{r.pedidoOriginalNoSite ? " (no site)" : " (não cadastrado)"}</span></p>
                  <p className="flex justify-between"><span>Horário do reenvio</span><span>{hora(r.hora)}</span></p>
                  <p className="flex justify-between"><span>Cookies errados</span><span>{r.qtdCookies}</span></p>
                  <p className="flex justify-between"><span>Quem foi indicado</span><span>{r.quemErrou ?? "Ainda não identificado"}{r.setor ? ` (${r.setor})` : ""}</span></p>
                  <p className="flex justify-between"><span>Fez a nova rota</span><span>{r.motoboyReenvio}</span></p>
                  {r.motoboyOriginal && <p className="flex justify-between"><span>Levou o pedido errado</span><span>{r.motoboyOriginal}</span></p>}
                </div>
                <div className="rounded-card bg-crosta-50 p-2 text-sm">
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-carvao-500">Taxa de entrega: digitada × lida</p>
                  <p className="flex justify-between"><span>Digitada pela equipe (vale)</span><span className="font-semibold">{formatBRL(r.taxaDigitadaCents)}</span></p>
                  <p className="flex justify-between"><span>Lida na foto</span><span className="font-semibold">{r.taxaLidaCents != null ? formatBRL(r.taxaLidaCents) : r.readStatus === "FALHOU" ? "não consegui ler" : r.readStatus ? "não apareceu" : "lendo / não lida"}</span></p>
                  {r.diferencaCents != null && <p className={`flex justify-between ${r.diferencaCents !== 0 ? "font-semibold text-vinho-500" : ""}`}><span>Diferença</span><span>{r.diferencaCents === 0 ? "nenhuma" : `${formatBRL(Math.abs(r.diferencaCents))} a ${r.diferencaCents > 0 ? "mais" : "menos"}`}</span></p>}
                  <p className="mt-1 text-[11px] text-carvao-500">Prejuízo estimado {formatBRL(r.prejuizoCents)}{r.estimado ? " (cookies pela média dos preços lidos)" : ""}. O valor dos cookies não vai pro motoboy.</p>
                </div>
                {r.motivos.length > 0 && <ul className="list-disc pl-4 text-xs text-crosta-600">{r.motivos.map((m) => <li key={m}>{m}</li>)}</ul>}
                {r.ajuste && <p className="rounded-card bg-crosta-50 p-2 text-xs text-carvao-700">Ajuste pedido: {r.ajuste}</p>}
                <div className="grid grid-cols-2 gap-2">
                  <button onClick={() => conferido(r)} disabled={r.conferido} className="btn-primary text-sm disabled:opacity-50">{r.conferido ? "Conferido" : "Marcar como conferido"}</button>
                  <button onClick={() => ajuste(r)} className="btn-secondary text-sm">Pedir ajuste</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {d.valores.length > 0 && (
        <div className="card space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Valores para analisar ao fechar o caixa</p>
          {d.valores.map((v) => (
            <div key={v.id} className="border-t border-carvao-100 pt-2 first:border-0 first:pt-0">
              <p className="text-sm font-semibold text-carvao-900">{v.numero ? `#${v.numero} · ` : ""}{v.cliente ?? "sem nome"} · {v.bairro}</p>
              <p className="text-xs text-carvao-500">{v.motoboy} · pago {v.pagoCents != null ? formatBRL(v.pagoCents) : "—"} · tabela {v.tabelaCents != null ? formatBRL(v.tabelaCents) : "não tem"}{v.fotoIfoodCents != null ? ` · foto do iFood ${formatBRL(v.fotoIfoodCents)}` : ""} · <span className={v.conferido ? "text-oliva-500" : "text-vinho-500"}>{v.motivo}{v.conferido ? " (conferido)" : ""}</span> · {foto(v.evidenceId, "ver foto")}</p>
            </div>
          ))}
        </div>
      )}

      {d.reclamacoes.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Reclamações do dia ({d.reclamacoes.length})</p>
          {d.reclamacoes.map((c) => (
            <div key={c.id} className="card space-y-1">
              <p className="text-sm font-semibold text-carvao-900">{hora(c.hora)} · {c.cliente ?? "cliente"}{c.pedido && ` · pedido #${c.pedido}`} · {(TIPOS_RECLAMACAO as Record<string, string>)[c.tipo] ?? c.tipo}</p>
              <p className="text-sm text-carvao-700">{c.descricao}</p>
              <p className={`text-xs font-semibold ${!c.respondida ? "text-vinho-500" : c.resolucao === "SOLUCIONADO" && c.humor === "TRANQUILO" ? "text-oliva-500" : "text-vinho-500"}`}>
                {c.respondida ? `${(RESOLUCAO_RECLAMACAO as Record<string, string>)[c.resolucao!]} · ${(HUMOR_CLIENTE as Record<string, string>)[c.humor!]}${c.observacao ? ` — ${c.observacao}` : ""}` : "Ainda sem resposta do fim do dia"}
              </p>
              {foto(c.evidenceId, "Ver print da conversa")}
            </div>
          ))}
        </div>
      )}

      {d.motoboys.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Fechamento dos motoboys</p>
          {d.motoboys.map((m) => (
            <div key={m.motoboyId} className="card space-y-1">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-carvao-900">{m.nome}</p>
                <span className={`pill ${m.fechado ? "bg-oliva-50 text-oliva-500" : "bg-crosta-100 text-carvao-700"}`}>{m.fechado ? "Fechado" : "Em aberto"}</span>
              </div>
              <div className="space-y-0.5 text-sm">
                <p className="flex justify-between"><span>Consumer ({m.consumerQtd})</span><span>{formatBRL(m.consumerCents)}</span></p>
                <p className="flex justify-between"><span>iFood e manuais ({m.ifoodQtd})</span><span>{formatBRL(m.ifoodCents)}</span></p>
                <p className="flex justify-between"><span>Reenvios</span><span>{formatBRL(m.reenviosCents)}</span></p>
                {(m.retornosCents > 0 || m.extrasCents > 0) && <p className="flex justify-between"><span>Retornos e taxas extras</span><span>{formatBRL(m.retornosCents + m.extrasCents)}</span></p>}
                {m.ajudaCombustivelCents > 0 && <p className="flex justify-between"><span>Ajuda de combustível</span><span>{formatBRL(m.ajudaCombustivelCents)}</span></p>}
                {!!m.ajusteAdmCents && <p className="flex justify-between text-xs text-vinho-500"><span>Ajuste da Administração{m.ajusteAdmMotivo ? ` (${m.ajusteAdmMotivo})` : ""}</span><span>{m.ajusteAdmCents > 0 ? "+" : "−"}{formatBRL(Math.abs(m.ajusteAdmCents))}</span></p>}
                <p className="flex justify-between border-t border-carvao-100 pt-1 font-semibold"><span>Total calculado</span><span>{formatBRL(m.totalCents)}</span></p>
                {m.fechado && <p className="flex justify-between"><span>Motoboy informou</span><span>{formatBRL(m.informadoCents ?? 0)}</span></p>}
              </div>
              {m.divergenciaCents ? <p className="text-xs font-semibold text-vinho-500">Divergência de {formatBRL(Math.abs(m.divergenciaCents))} {m.divergenciaCents > 0 ? "a mais" : "a menos"}{m.motivo ? ` — ${m.motivo}` : ""}</p> : null}
              {m.fechado && (
                <p className="text-xs text-carvao-500">Cartão (extrato): {formatBRL(m.cartaoCents)} · dinheiro entregue: {formatBRL(m.dinheiroEntregueCents)}</p>
              )}
              <div className="flex flex-wrap gap-3">{foto(m.fotoConsumer, "Ver foto do Consumer")}{foto(m.fotoExtrato, "Ver extrato da maquininha")}{foto(m.fotoDinheiro, "Ver foto do dinheiro entregue")}</div>
            </div>
          ))}
        </div>
      )}

      {d.caixa && (
        <div className="card space-y-1 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Caixa e maquininhas</p>
          <p className="flex justify-between"><span>Abertura</span><span className="font-semibold">{formatBRL(d.caixa.aberturaCents)}</span></p>
          <p className="flex justify-between"><span>Esperado agora</span><span>{formatBRL(d.caixa.esperadoCents)}</span></p>
          <p className="flex justify-between"><span>Fechamento</span><span className="font-semibold">{d.caixa.fechado ? `${formatBRL(d.caixa.contadoCents ?? 0)}${d.caixa.divergenciaCents ? ` (divergência ${formatBRL(d.caixa.divergenciaCents)})` : ""}` : "ainda aberto"}</span></p>
          {d.caixa.divergenciaCents ? <p className="text-xs text-vinho-500">{d.caixa.motivo}</p> : null}
          <div className="flex gap-3">{foto(d.caixa.fotoAbertura, "Ver foto da abertura")}{foto(d.caixa.fotoFechamento, "Ver foto do fechamento")}</div>
          {d.maquininhasPendentes.length > 0 ? <p className="text-xs font-semibold text-vinho-500">Ainda precisam voltar: {d.maquininhasPendentes.join("; ")}</p> : <p className="text-xs text-oliva-500">Todas as maquininhas voltaram.</p>}
        </div>
      )}
    </div>
  );
}
