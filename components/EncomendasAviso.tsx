"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatBRL } from "@/lib/money";

type Linha = { id: string; numero: number; cliente: string; hora: number | null; resumo: string; confirmada: boolean; pago: boolean; saldoCents: number; aguardandoPagamento: boolean; pronta: boolean; retirada: boolean };
type Dados = { podeAcessar: boolean; listaPendente: string | null; hoje: Linha[]; amanha: Linha[]; pendencias: { total: number; urgentes: number; itens: { chave: string; prioridade: string; titulo: string }[] } };

const hora = (m: number | null) => (m == null ? "—" : `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, "0") : ""}`);

function Lista({ titulo, itens, vazio }: { titulo: string; itens: Linha[]; vazio: string }) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-carvao-500">{titulo} ({itens.length})</p>
      {itens.length === 0 ? <p className="text-sm text-carvao-500">{vazio}</p> : (
        <ul className="space-y-1.5">
          {itens.map((e) => (
            <li key={e.id} className="rounded-lg border border-carvao-100 bg-white p-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><b>{hora(e.hora)}</b> · {e.cliente} <span className="text-xs text-carvao-500">nº {e.numero}</span></span>
                <span className={`text-xs font-bold ${e.pago ? "text-oliva-500" : "text-crosta-600"}`}>{e.retirada ? "RETIRADA" : e.pago ? "PAGA" : e.aguardandoPagamento ? `SEM ENTRADA · falta ${formatBRL(e.saldoCents)}` : `Falta ${formatBRL(e.saldoCents)}`}</span>
              </div>
              <p className="text-xs text-carvao-700">{e.resumo}</p>
              {!e.confirmada && <p className="text-xs font-semibold text-crosta-600">Ainda não confirmada (aguardando pagamento)</p>}
              {e.confirmada && !e.pronta && !e.retirada && <p className="text-xs text-carvao-500">Ainda não está pronta</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Aviso fixo ao abrir o caixa/expediente: encomendas de hoje e amanhã e o que está pendente (cobrar, avisar produção…). */
export function EncomendasAviso({ destaque = false }: { destaque?: boolean }) {
  const [d, setD] = useState<Dados | null>(null);
  useEffect(() => { fetch("/api/delivery/encomendas-do-dia").then((r) => (r.ok ? r.json() : null)).then(setD).catch(() => setD(null)); }, []);
  if (!d) return null;
  const vazio = d.hoje.length === 0 && d.amanha.length === 0 && d.pendencias.total === 0;
  return (
    <div className={`space-y-3 rounded-2xl border p-4 ${destaque ? "border-vinho-500 bg-vinho-50" : "border-crosta-300 bg-crosta-50"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-display text-base font-semibold text-vinho-500">🍪 Encomendas de hoje: {d.hoje.length}{d.amanha.length > 0 && ` · amanhã: ${d.amanha.length}`}</p>
        {d.podeAcessar && <Link href="/encomendas/nova" className="btn-primary px-3 py-1.5 text-sm">Registrar encomenda</Link>}
      </div>
      {d.listaPendente && (
        <div className="rounded-lg border-2 border-vinho-500 bg-white p-3">
          <p className="text-sm font-bold text-vinho-500">📤 Falta enviar a lista das encomendas de {d.listaPendente.split("-").reverse().join("/")} para a Amanda e o Aurelio</p>
          <p className="text-xs text-carvao-700">A agenda desse dia já está fechada. A lista leva tudo o que a produção precisa.</p>
          <Link href="/delivery/encomendas-amanha" className="btn-primary mt-2 inline-block px-3 py-1.5 text-sm">Abrir a lista e enviar</Link>
        </div>
      )}
      {d.pendencias.total > 0 && (
        <div className="rounded-lg border border-crosta-300 bg-white p-2">
          <p className="text-sm font-semibold text-vinho-500">⚠ {d.pendencias.total} pendência{d.pendencias.total === 1 ? "" : "s"} nas encomendas{d.pendencias.urgentes > 0 && ` (${d.pendencias.urgentes} urgente${d.pendencias.urgentes === 1 ? "" : "s"})`}</p>
          <ul className="mt-1 list-disc pl-5 text-xs text-carvao-700">{d.pendencias.itens.map((p) => <li key={p.chave}>{p.titulo}</li>)}</ul>
          {d.podeAcessar && <Link href="/encomendas/pendencias" className="mt-1 inline-block text-xs font-semibold text-vinho-500 hover:underline">Ver e resolver →</Link>}
        </div>
      )}
      {vazio ? <p className="text-sm text-carvao-500">Nenhuma encomenda para hoje ou amanhã e nenhuma pendência.</p> : (
        <>
          <Lista titulo="Hoje" itens={d.hoje} vazio="Nenhuma encomenda para hoje." />
          <Lista titulo="Amanhã" itens={d.amanha} vazio="Nenhuma encomenda para amanhã." />
        </>
      )}
      {d.podeAcessar && <Link href="/encomendas" className="inline-block text-xs font-semibold text-vinho-500 hover:underline">Abrir as encomendas →</Link>}
    </div>
  );
}
