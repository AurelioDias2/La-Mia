"use client";

import { useCallback, useEffect, useState } from "react";
import { formatBRL } from "@/lib/money";
import { DecidirDivergencia, MudarTotalDoDia } from "@/components/DivergenciaAdm";

type Linha = {
  motoboyId: string; nome: string; entregas: number; calculadoCents: number; totalCents: number; ajuste: { totalCents: number; motivo: string } | null;
  fechado: boolean; informadoCents: number | null;
  divergencia: { status: "NENHUMA" | "PENDENTE" | "APROVADA" | "MANTIDA" | "AJUSTADA"; closingId: string; calculadoCents: number; informadoCents: number; justificativa: string | null } | null;
};
type Dia = { data: string; status: "ABERTO" | "PENDENTE" | "FECHADO"; motoboys: Linha[]; totalCents: number };
type Resposta = { dias: { data: string; status: string }[]; dia: Dia | null };
const br = (iso: string) => iso.split("-").reverse().join("/");
const ROTULO: Record<string, string> = { ABERTO: "em andamento", PENDENTE: "enviado com pendências", FECHADO: "enviado" };

export default function ValoresDoDiaPage() {
  const [nivel, setNivel] = useState<string | null>(null);
  const [dias, setDias] = useState<Resposta["dias"] | null>(null);
  const [data, setData] = useState("");
  const [dia, setDia] = useState<Dia | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);

  const carregar = useCallback(async (d: string) => {
    setCarregando(true); setErro(null);
    const res = await fetch(`/api/delivery/valores-do-dia${d ? `?data=${d}` : ""}`);
    const corpo = await res.json().catch(() => null);
    setCarregando(false);
    if (!res.ok) { setDia(null); setErro(corpo?.message ?? "Não foi possível carregar."); return; }
    setDias(corpo.dias); setDia(corpo.dia);
  }, []);

  useEffect(() => {
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level));
    carregar("");
  }, [carregar]);

  function escolher(d: string) { setData(d); if (d) carregar(d); else setDia(null); }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-semibold text-vinho-500">Valores dos motoboys por dia</h1>
        <p className="text-sm text-carvao-500">Escolha o dia (mesmo que já esteja encerrado e com o caixa fechado) para ver quanto cada motoboy fez{nivel === "ADMIN" ? " e mudar o valor de quem precisar" : ""}.</p>
      </div>

      <div className="card space-y-2">
        <label className="field-label">Dia</label>
        <input type="date" className="field-input" value={data} onChange={(e) => escolher(e.target.value)} />
        {dias && dias.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {dias.slice(0, 10).map((d) => (
              <button key={d.data} type="button" onClick={() => escolher(d.data)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${data === d.data ? "border-vinho-500 bg-vinho-500 text-white" : "border-carvao-100 bg-white text-carvao-700"}`}>{br(d.data).slice(0, 5)}</button>
            ))}
          </div>
        )}
      </div>

      {carregando && <p className="text-sm text-carvao-500">Carregando…</p>}
      {erro && <div className="card"><p className="text-sm text-vinho-500">{erro}</p></div>}
      {!dia && !erro && !carregando && <p className="text-sm text-carvao-500">Escolha um dia acima.</p>}

      {dia && (
        <>
          <div className="card flex items-center justify-between">
            <div>
              <p className="font-semibold text-carvao-900">{br(dia.data)}</p>
              <p className="text-xs text-carvao-500">Dia {ROTULO[dia.status] ?? dia.status} · {dia.motoboys.length} motoboy(s)</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-carvao-500">Total do dia</p>
              <p className="font-display text-xl font-semibold text-vinho-500">{formatBRL(dia.totalCents)}</p>
            </div>
          </div>
          {dia.motoboys.length === 0 && <p className="text-sm text-carvao-500">Nenhum motoboy trabalhou nesse dia.</p>}
          {dia.motoboys.map((m) => (
            <div key={m.motoboyId} className="card space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-carvao-900">{m.nome}</p>
                  <p className="text-xs text-carvao-500">{m.entregas} entrega(s){m.fechado ? "" : " · ainda sem fechamento"}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-carvao-500">Fez no dia</p>
                  <p className="font-display text-lg font-semibold text-carvao-900">{formatBRL(m.totalCents)}</p>
                </div>
              </div>
              <div className="space-y-0.5 text-xs text-carvao-700">
                <p className="flex justify-between"><span>O sistema calculou</span><span>{formatBRL(m.calculadoCents)}</span></p>
                {m.informadoCents !== null && <p className="flex justify-between"><span>O motoboy informou</span><span>{formatBRL(m.informadoCents)}</span></p>}
              </div>
              {m.ajuste && <p className="rounded-card bg-crosta-50 p-2 text-xs text-carvao-700">Valor mudado pela Administração. Motivo: {m.ajuste.motivo}</p>}
              {m.divergencia?.status === "PENDENTE" && nivel === "ADMIN" && (
                <DecidirDivergencia closingId={m.divergencia.closingId} nome={m.nome} calculadoCents={m.divergencia.calculadoCents} informadoCents={m.divergencia.informadoCents} justificativa={m.divergencia.justificativa} onDone={() => carregar(dia.data)} />
              )}
              {m.divergencia?.status === "PENDENTE" && nivel !== "ADMIN" && <p className="rounded-card bg-crosta-100 p-2 text-xs font-semibold text-carvao-700">Divergência esperando a Administração.</p>}
              {nivel === "ADMIN" && (
                <div className="border-t border-carvao-100 pt-2">
                  <MudarTotalDoDia data={dia.data} motoboyId={m.motoboyId} nome={m.nome} totalAtualCents={m.totalCents} ajustado={!!m.ajuste} onDone={() => carregar(dia.data)} />
                </div>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
