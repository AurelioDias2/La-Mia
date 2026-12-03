"use client";

import { pedirTexto, avisar } from "@/lib/dialogo";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ReenvioForm } from "@/components/ReenvioForm";
import { ReenvioRapidoForm } from "@/components/ReenvioRapidoForm";
import { AdicionalForm, ExtraDirecaoForm, RetornoForm } from "@/components/OcorrenciaForms";
import { rotuloMotivo } from "@/lib/comanda-campos";
import { DESTINOS_PRODUTO, MOTIVOS_RETORNO, MOTIVOS_TAXA_EXTRA, ORIGENS_PEDIDO, ROTULO_RESPONSABILIDADE, TIPOS_ERRO } from "@/lib/delivery-labels";
import { pedirCorrecao } from "@/lib/pedir-correcao";
import { formatBRL } from "@/lib/money";

type Motoboy = { id: string; fullName: string; nickname: string | null };
type Rota = { id: string; motoboyId: string; departedAt: string; returnedAt: string | null };
type Produto = { id: string; name: string; qtyAffected: number; qtyResent: number; qtyReturned: number; qtyLost: number; unitPriceCents: number | null; totalCents: number | null; priceSource: string; destination: string | null };
type Reenvio = {
  id: string; origin: string; originalOrderNumber: string | null; customerName: string | null; motoboyId: string; errorType: string; description: string;
  involvedName: string | null; responsibility: string; evidenceId: string; reentregaFeeCents: number; returnFeeCents: number; otherExpenseCents: number;
  productsCents: number; totalCents: number; reviewStatus: "OK" | "PENDENTE" | "APROVADO"; reviewReasons: string[]; reviewNote: string | null; status: "ATIVO" | "CANCELADO"; cancelReason: string | null; products: Produto[];
};
type Retorno = { id: string; motoboyId: string; reason: string; description: string; amountCents: number; orderNumber: string | null; evidenceId: string; status: "ATIVO" | "CANCELADO"; cancelReason: string | null; incidentId: string | null };
type Taxa = { id: string; motoboyId: string; reason: string; description: string; requestedCents: number; registeredCents: number; evidenceId: string | null; reviewStatus: "OK" | "PENDENTE" | "APROVADO"; reviewReasons: string[]; status: "ATIVO" | "CANCELADO"; cancelReason: string | null };
type Dados = {
  reenvios: Reenvio[]; retornos: Retorno[]; taxasExtras: Taxa[];
  resumo: { ocorrencias: number; produtosCents: number; reentregaCents: number; retornoCents: number; outrasDespesasCents: number; totalErrosCents: number; taxasExtrasCents: number; noPagamentoDosMotoboysCents: number };
} | null;
type Dia = { motoboys: Motoboy[]; rotas: Rota[] } | null;

type Tela = null | "REENVIO" | "RAPIDO" | "RETORNO" | "TAXA";

export default function OcorrenciasPage() {
  const [dados, setDados] = useState<Dados | undefined>(undefined);
  const [dia, setDia] = useState<Dia>(null);
  const [nivel, setNivel] = useState<string | null>(null);
  const [tela, setTela] = useState<Tela>(null);

  async function load() {
    const [o, d] = await Promise.all([fetch("/api/delivery/ocorrencias").then((r) => r.json()), fetch("/api/delivery/entregas").then((r) => r.json())]);
    setDados(o);
    setDia(d);
  }
  useEffect(() => {
    load();
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level));
  }, []);

  async function acao(url: string, body?: unknown) {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível concluir.");
    load();
  }
  const cancelar = async (url: string, o: string) => { const m = await pedirTexto(`Cancelar ${o}? Continua guardado. Motivo:`); if (m) acao(url, { reason: m }); };
  const aprovar = async (url: string) => { const n = await pedirTexto("Conferi a foto e os dados. Observação (opcional):", { opcional: true }); if (n === null) return; acao(url, { note: n }); };

  if (dados === undefined || (dados && !dia)) return <p className="text-carvao-500">Carregando…</p>;
  if (dados === null) {
    return (
      <div className="card">
        <p className="font-semibold text-carvao-900">Não há expediente aberto hoje.</p>
        <Link href="/delivery/expediente/abrir" className="btn-primary mt-3 block text-center">Abrir expediente</Link>
      </div>
    );
  }

  const motoboys = dia!.motoboys;
  const nome = (id: string) => { const m = motoboys.find((x) => x.id === id); return m ? m.nickname || m.fullName : "—"; };
  const semRetorno = dados.reenvios.filter((r) => r.status === "ATIVO" && r.returnFeeCents === 0 && !dados.retornos.some((x) => x.incidentId === r.id && x.status === "ATIVO"))
    .map((r) => ({ id: r.id, label: `${r.originalOrderNumber ? `#${r.originalOrderNumber} ` : ""}${nome(r.motoboyId)} — ${TIPOS_ERRO[r.errorType as keyof typeof TIPOS_ERRO] ?? r.errorType}` }));

  if (tela === "REENVIO") return <ReenvioForm motoboys={motoboys} rotas={dia!.rotas} onDone={() => { setTela(null); load(); }} onCancel={() => setTela(null)} />;
  if (tela === "RAPIDO") return <ReenvioRapidoForm pedido={null} motoboys={motoboys} onDone={() => { setTela(null); load(); }} onCancel={() => setTela(null)} />;
  if (tela === "RETORNO") return <RetornoForm motoboys={motoboys} incidentes={semRetorno} onDone={() => { setTela(null); load(); }} onCancel={() => setTela(null)} />;
  if (tela === "TAXA" && nivel !== "ADMIN") return <AdicionalForm motoboys={motoboys} onDone={() => { setTela(null); load(); }} onCancel={() => setTela(null)} />;
  if (tela === "TAXA") return <ExtraDirecaoForm motoboys={motoboys} onDone={() => { setTela(null); load(); }} onCancel={() => setTela(null)} />;

  const r = dados.resumo;
  const ver = (id: string) => <a href={`/api/delivery/evidence/${id}`} target="_blank" rel="noreferrer" className="text-carvao-700 hover:underline">Ver foto</a>;

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-semibold text-vinho-500">Ocorrências de hoje</h1>

      <div className="grid gap-2">
        <button onClick={() => setTela("RAPIDO")} className="btn-primary">Reenvio rápido</button>
        <button onClick={() => setTela("REENVIO")} className="btn-secondary text-sm">Reenvio completo (com todos os detalhes)</button>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => setTela("RETORNO")} className="btn-secondary text-sm">Retorno de motoboy</button>
          <button onClick={() => setTela("TAXA")} className="btn-secondary text-sm">{nivel === "ADMIN" ? "Taxa extra" : "Pedir adicional"}</button>
        </div>
      </div>

      <div className="card">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-carvao-500">Resumo do dia</p>
        <div className="space-y-1 text-sm">
          <p className="flex justify-between"><span>Pedidos errados</span><span className="font-semibold">{r.ocorrencias}</span></p>
          <p className="flex justify-between"><span>Cookies afetados (preço da comanda)</span><span className="font-semibold">{formatBRL(r.produtosCents)}</span></p>
          <p className="flex justify-between"><span>Reentregas</span><span>{formatBRL(r.reentregaCents)}</span></p>
          <p className="flex justify-between"><span>Retornos</span><span>{formatBRL(r.retornoCents)}</span></p>
          <p className="flex justify-between"><span>Outras despesas</span><span>{formatBRL(r.outrasDespesasCents)}</span></p>
          <p className="flex justify-between border-t border-carvao-100 pt-1 font-semibold text-vinho-500"><span>Valor total dos erros</span><span>{formatBRL(r.totalErrosCents)}</span></p>
          <p className="flex justify-between"><span>Taxas extras</span><span>{formatBRL(r.taxasExtrasCents)}</span></p>
          <p className="flex justify-between border-t border-carvao-100 pt-1 font-semibold"><span>Entra no pagamento dos motoboys</span><span>{formatBRL(r.noPagamentoDosMotoboysCents)}</span></p>
        </div>
        <p className="mt-2 text-[11px] text-carvao-500">O valor dos cookies é o preço da comanda (indicador de gestão, não custo de fabricação) e nunca entra no pagamento do motoboy.</p>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Pedidos errados / reenvios</p>
        {dados.reenvios.length === 0 && <p className="text-sm text-carvao-500">Nenhum hoje.</p>}
        {dados.reenvios.map((o) => (
          <div key={o.id} className={`card ${o.status === "CANCELADO" ? "opacity-50" : ""}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-carvao-900">
                  {ORIGENS_PEDIDO[o.origin as keyof typeof ORIGENS_PEDIDO]} {o.originalOrderNumber && `#${o.originalOrderNumber}`} · {nome(o.motoboyId)}
                </p>
                <p className="text-xs text-carvao-500">{TIPOS_ERRO[o.errorType as keyof typeof TIPOS_ERRO]} — {o.description}</p>
                {o.involvedName && <p className="text-xs text-carvao-500">Envolvido: {o.involvedName} · {ROTULO_RESPONSABILIDADE[o.responsibility]}</p>}
              </div>
              <p className="shrink-0 font-display text-lg font-semibold text-vinho-500">{formatBRL(o.totalCents)}</p>
            </div>
            <ul className="mt-1 space-y-0.5 text-xs text-carvao-700">
              {o.products.map((p) => (
                <li key={p.id}>
                  {p.qtyAffected}× {p.name} {p.totalCents != null ? `= ${formatBRL(p.totalCents)}` : "(sem valor)"}
                  {p.destination && ` · ${DESTINOS_PRODUTO[p.destination as keyof typeof DESTINOS_PRODUTO]}`}
                  <span className="text-carvao-300"> ({p.priceSource === "IA" ? "lido da foto" : p.priceSource === "CORRIGIDO" ? "corrigido" : p.priceSource === "MANUAL" ? "digitado" : "sem valor"})</span>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-carvao-500">
              Reentrega {formatBRL(o.reentregaFeeCents)}{o.returnFeeCents > 0 && ` · retorno ${formatBRL(o.returnFeeCents)}`}{o.otherExpenseCents > 0 && ` · outras ${formatBRL(o.otherExpenseCents)}`}
            </p>
            {o.status === "ATIVO" && <p className="mt-1 rounded-card bg-oliva-50 p-1.5 text-xs font-semibold text-oliva-500">Reenvio registrado — pode liberar a sacola para {nome(o.motoboyId)}</p>}
            {o.status === "CANCELADO" && <p className="text-xs font-semibold text-vinho-500">Cancelado: {o.cancelReason}</p>}
            {o.reviewReasons.includes("AJUSTE_SOLICITADO") && o.reviewNote && <p className="mt-1 rounded-card bg-crosta-50 p-1.5 text-xs font-semibold text-vinho-500">A Administração pediu um ajuste: {o.reviewNote}</p>}
            {nivel === "ADMIN" && o.status === "ATIVO" && o.reviewStatus === "PENDENTE" && <ul className="mt-1 list-disc pl-4 text-xs text-crosta-600">{o.reviewReasons.map((c) => <li key={c}>{rotuloMotivo(c)}</li>)}</ul>}
            {o.reviewStatus === "APROVADO" && <p className="text-xs font-semibold text-oliva-500">Conferido pela Administração</p>}
            <div className="mt-1 flex flex-wrap gap-3 text-xs font-semibold">
              {ver(o.evidenceId)}
              {o.status === "ATIVO" && (nivel === "ADMIN"
                ? <button onClick={() => cancelar(`/api/delivery/reenvios/${o.id}/cancelar`, "essa ocorrência")} className="text-vinho-500 hover:underline">Cancelar</button>
                : <button onClick={() => pedirCorrecao("CANCELAR_REENVIO", o.id, "Pedir à Administração para cancelar essa ocorrência de pedido errado.")} className="text-vinho-500 hover:underline">Pedir correção</button>)}
              {nivel === "ADMIN" && o.status === "ATIVO" && o.reviewStatus === "PENDENTE" && <button onClick={() => aprovar(`/api/delivery/reenvios/${o.id}/aprovar`)} className="text-oliva-500 hover:underline">Aprovar</button>}
              {nivel === "ADMIN" && o.status === "ATIVO" && o.involvedName && o.responsibility === "EM_APURACAO" && (
                <>
                  <button onClick={() => acao(`/api/delivery/reenvios/${o.id}/responsabilidade`, { status: "CONFIRMADA" })} className="text-carvao-700 hover:underline">Confirmar responsável</button>
                  <button onClick={() => acao(`/api/delivery/reenvios/${o.id}/responsabilidade`, { status: "DESCARTADA" })} className="text-carvao-700 hover:underline">Descartar</button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      {dados.retornos.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Retornos de motoboy</p>
          {dados.retornos.map((o) => (
            <div key={o.id} className={`card ${o.status === "CANCELADO" ? "opacity-50" : ""}`}>
              <div className="flex justify-between gap-2">
                <p className="text-sm font-semibold text-carvao-900">{nome(o.motoboyId)} · {MOTIVOS_RETORNO[o.reason as keyof typeof MOTIVOS_RETORNO]}{o.orderNumber && ` · #${o.orderNumber}`}</p>
                <p className="font-display text-base font-semibold text-vinho-500">{formatBRL(o.amountCents)}</p>
              </div>
              <p className="text-xs text-carvao-500">{o.description}{o.incidentId && " · ligado a pedido errado"}</p>
              {o.status === "CANCELADO" && <p className="text-xs font-semibold text-vinho-500">Cancelado: {o.cancelReason}</p>}
              <div className="mt-1 flex gap-3 text-xs font-semibold">{ver(o.evidenceId)}{o.status === "ATIVO" && (nivel === "ADMIN"
                ? <button onClick={() => cancelar(`/api/delivery/retornos/${o.id}/cancelar`, "esse retorno")} className="text-vinho-500 hover:underline">Cancelar</button>
                : <button onClick={() => pedirCorrecao("CANCELAR_RETORNO", o.id, "Pedir à Administração para cancelar esse retorno.")} className="text-vinho-500 hover:underline">Pedir correção</button>)}</div>
            </div>
          ))}
        </div>
      )}

      {dados.taxasExtras.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Taxas extras</p>
          {dados.taxasExtras.map((o) => (
            <div key={o.id} className={`card ${o.status === "CANCELADO" ? "opacity-50" : ""}`}>
              <div className="flex justify-between gap-2">
                <p className="text-sm font-semibold text-carvao-900">{nome(o.motoboyId)} · {MOTIVOS_TAXA_EXTRA[o.reason as keyof typeof MOTIVOS_TAXA_EXTRA]}</p>
                <p className="font-display text-base font-semibold text-vinho-500">{formatBRL(o.registeredCents)}</p>
              </div>
              <p className="text-xs text-carvao-500">Pediu {formatBRL(o.requestedCents)} · {o.description}</p>
              {o.status === "ATIVO" && o.reviewStatus === "PENDENTE" && <ul className="mt-1 list-disc pl-4 text-xs text-crosta-600">{o.reviewReasons.map((c) => <li key={c}>{rotuloMotivo(c)}</li>)}</ul>}
              {o.reviewStatus === "APROVADO" && <p className="text-xs font-semibold text-oliva-500">Conferido pela Administração</p>}
              {o.status === "CANCELADO" && <p className="text-xs font-semibold text-vinho-500">Cancelado: {o.cancelReason}</p>}
              <div className="mt-1 flex gap-3 text-xs font-semibold">
                {o.evidenceId ? ver(o.evidenceId) : <span className="text-carvao-500">Lançado pela Direção</span>}
                {o.status === "ATIVO" && (nivel === "ADMIN"
                  ? <button onClick={() => cancelar(`/api/delivery/taxas-extras/${o.id}/cancelar`, "essa taxa extra")} className="text-vinho-500 hover:underline">Cancelar</button>
                  : <button onClick={() => pedirCorrecao("CANCELAR_TAXA_EXTRA", o.id, "Pedir à Administração para cancelar essa taxa extra.")} className="text-vinho-500 hover:underline">Pedir correção</button>)}
                {nivel === "ADMIN" && o.status === "ATIVO" && o.reviewStatus === "PENDENTE" && <button onClick={() => aprovar(`/api/delivery/taxas-extras/${o.id}/aprovar`)} className="text-oliva-500 hover:underline">Aprovar</button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
