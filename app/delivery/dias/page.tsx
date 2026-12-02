"use client";

import { pedirTexto, avisar } from "@/lib/dialogo";
import { useEffect, useState } from "react";
import { formatBRL } from "@/lib/money";
import { AnexarExtrato } from "@/components/AnexarExtrato";
import { ExportarBotoes } from "@/components/ExportarBotoes";

type Dia = {
  id: string; data: string; status: "ABERTO" | "PENDENTE" | "FECHADO"; abertoPor: string; encerradoPor: string | null; encerradoEm: string | null; nota: string | null; pendencias: string[];
  caixa: { contadoCents: number; divergenciaCents: number; motivo: string | null } | null; totalMotoboysCents: number;
  fechamentos: { id: string; motoboy: string; cartaoCents: number; temExtrato: boolean; extratoEvidenceId: string | null }[];
};
const br = (iso: string) => iso.split("-").reverse().join("/");
const ROTULO = { ABERTO: "Em andamento", PENDENTE: "Enviado com pendências", FECHADO: "Enviado" } as const;

export default function DiasPage() {
  const [dias, setDias] = useState<Dia[] | null | undefined>(undefined);
  const [nivel, setNivel] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/delivery/dias");
    setDias(res.ok ? await res.json() : null);
  }
  useEffect(() => { load(); fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level)); }, []);

  async function reabrir(d: Dia) {
    const motivo = await pedirTexto(`Reabrir o dia ${br(d.data)}? O caixa também é reaberto e o fechamento antigo continua guardado. Motivo:`);
    if (!motivo) return;
    const res = await fetch("/api/delivery/expediente/reabrir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shiftId: d.id, reason: motivo }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível reabrir.");
    load();
  }

  if (dias === undefined) return <p className="text-carvao-500">Carregando…</p>;
  if (dias === null) return <div className="card"><p className="text-sm text-carvao-700">Os dias enviados são da Administração e do responsável pelo setor.</p></div>;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-vinho-500">Dias enviados</h1>
        <p className="text-sm text-carvao-500">Cada dia encerrado pela equipe, com o caixa contado e o que ficou faltando.</p>
      </div>
      {dias.length === 0 && <p className="text-sm text-carvao-500">Nenhum dia ainda.</p>}
      {dias.map((d) => (
        <div key={d.id} className="card space-y-1">
          <div className="flex items-center justify-between">
            <p className="font-display text-lg font-semibold text-vinho-500">{br(d.data)}</p>
            <span className={`pill ${d.status === "FECHADO" ? "bg-carvao-100 text-carvao-700" : d.status === "PENDENTE" ? "bg-crosta-100 text-crosta-600" : "bg-oliva-50 text-oliva-500"}`}>{ROTULO[d.status]}</span>
          </div>
          <p className="text-xs text-carvao-500">Aberto por {d.abertoPor}{d.encerradoPor && ` · encerrado por ${d.encerradoPor} às ${d.encerradoEm ? new Date(d.encerradoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : ""}`}</p>
          <p className="flex justify-between text-sm"><span>Total dos motoboys fechados</span><span className="font-semibold">{formatBRL(d.totalMotoboysCents)}</span></p>
          {d.caixa ? (
            <p className="flex justify-between text-sm"><span>Caixa contado</span><span className="font-semibold">{formatBRL(d.caixa.contadoCents)}</span></p>
          ) : <p className="text-xs text-carvao-500">Caixa não fechado.</p>}
          {d.caixa && d.caixa.divergenciaCents !== 0 && <p className="text-xs font-semibold text-vinho-500">Divergência no caixa: {formatBRL(d.caixa.divergenciaCents)} — {d.caixa.motivo}</p>}
          {d.pendencias.length > 0 && <ul className="list-disc pl-4 text-xs text-crosta-600">{d.pendencias.map((p) => <li key={p}>{p}</li>)}</ul>}
          {d.nota && <p className="text-xs text-carvao-700">“{d.nota}”</p>}
          <ExportarBotoes params={{ relatorio: "dia", data: d.data }} rotulo="Resumo completo desse dia (mensagem, PDF ou Excel)" />
          {nivel === "ADMIN" && d.fechamentos.length > 0 && (
            <div className="space-y-2 border-t border-carvao-100 pt-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Extrato da maquininha</p>
              {d.fechamentos.map((f) => (
                <div key={f.id} className="space-y-1">
                  <p className="flex justify-between text-sm"><span>{f.motoboy}</span><span className={f.temExtrato ? "text-oliva-500" : "text-crosta-600"}>{f.temExtrato ? `${formatBRL(f.cartaoCents)} · com foto` : "sem extrato"}</span></p>
                  {f.extratoEvidenceId && <a href={`/api/delivery/evidence/${f.extratoEvidenceId}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-carvao-700 underline">Ver extrato</a>}
                  <AnexarExtrato closingId={f.id} nome={f.motoboy} cartaoCents={f.cartaoCents} temExtrato={f.temExtrato} onDone={load} />
                </div>
              ))}
            </div>
          )}
          {nivel === "ADMIN" && d.status !== "ABERTO" && <button onClick={() => reabrir(d)} className="text-xs font-semibold text-vinho-500 hover:underline">Reabrir esse dia</button>}
        </div>
      ))}
    </div>
  );
}
