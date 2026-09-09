"use client";

import { useEffect, useState } from "react";
import { DIAS_SEMANA_LABEL } from "@/lib/dias-semana";

type Employee = {
  id: string;
  fullName: string;
  weeklyDayOff: number | null;
  functions: { role: "PRINCIPAL" | "SECUNDARIA"; jobFunction: { name: string; sector: string } }[];
};

export default function FolgaSemanalPage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [salvandoId, setSalvandoId] = useState<string | null>(null);
  const [salvoId, setSalvoId] = useState<string | null>(null);
  const [sorteando, setSorteando] = useState(false);
  const [resultadoSorteio, setResultadoSorteio] = useState<string | null>(null);
  const [detalhesSorteio, setDetalhesSorteio] = useState<{ employeeId: string; nome: string; weeklyDayOff: number }[] | null>(null);
  const [sorteandoSetor, setSorteandoSetor] = useState<string | null>(null);
  const [resultadoSorteioSetor, setResultadoSorteioSetor] = useState<Record<string, string>>({});
  const [detalhesSorteioSetor, setDetalhesSorteioSetor] = useState<
    Record<string, { employeeId: string; nome: string; weeklyDayOff: number }[]>
  >({});
  const [fechamentos, setFechamentos] = useState<Record<string, number | null>>({});
  const [limpandoSetor, setLimpandoSetor] = useState<string | null>(null);
  const [resultadoLimpeza, setResultadoLimpeza] = useState<Record<string, string>>({});

  async function load() {
    const res = await fetch("/api/employees?status=ATIVO");
    setEmployees(await res.json());
  }

  async function loadFechamentos() {
    const res = await fetch("/api/admin/sector-closed-weekday");
    const data = (await res.json()) as { sector: string; closedWeekday: number | null }[];
    setFechamentos(Object.fromEntries(data.map((d) => [d.sector, d.closedWeekday])));
  }

  useEffect(() => {
    load();
    loadFechamentos();
  }, []);

  async function limparSetor(setor: string) {
    if (
      !confirm(
        `Zerar a folga semanal individual de TODO MUNDO da ${setor}? Esse setor ainda folga junto no dia de fechamento fixo — isso tira qualquer dia individual que tenha sido definido/sorteado por engano. Não mexe no fechamento da loja, só na folga de cada pessoa.`
      )
    ) {
      return;
    }
    setLimpandoSetor(setor);
    setResultadoLimpeza((prev) => ({ ...prev, [setor]: "" }));
    const res = await fetch("/api/admin/employees/limpar-folga-semanal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sector: setor }),
    });
    setLimpandoSetor(null);
    const data = await res.json();
    if (!res.ok) {
      setResultadoLimpeza((prev) => ({ ...prev, [setor]: data.error ?? "Não foi possível limpar." }));
      return;
    }
    setResultadoLimpeza((prev) => ({ ...prev, [setor]: `${data.limpos} pessoa${data.limpos === 1 ? "" : "s"} zerada${data.limpos === 1 ? "" : "s"}.` }));
    load();
  }

  async function alterar(employeeId: string, value: string) {
    setSalvandoId(employeeId);
    setSalvoId(null);
    await fetch(`/api/employees/${employeeId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "ALTERAR_FOLGA_SEMANAL",
        weeklyDayOff: value === "" ? null : Number(value),
      }),
    });
    setSalvandoId(null);
    setSalvoId(employeeId);
    setTimeout(() => setSalvoId(null), 1500);
    load();
  }

  async function sortear() {
    if (
      !confirm(
        "Sortear a folga semanal de todo mundo que ainda não tem uma definida? Distribui entre segunda e sábado, sem concentrar uma função inteira no mesmo dia. Quem já tem um dia definido não é afetado."
      )
    ) {
      return;
    }
    setSorteando(true);
    setResultadoSorteio(null);
    setDetalhesSorteio(null);
    const res = await fetch("/api/admin/employees/sortear-folga-semanal", { method: "POST" });
    setSorteando(false);
    const data = await res.json();
    if (!res.ok) {
      setResultadoSorteio(data.error ?? "Não foi possível sortear a folga semanal.");
      return;
    }
    setResultadoSorteio(
      data.semFolgaAntes === 0
        ? "Todo mundo já tinha uma folga semanal definida."
        : `${data.atribuidos} de ${data.semFolgaAntes} sorteados.${
            data.erros?.length > 0 ? ` ${data.erros.length} com erro (${data.erros.map((e: any) => e.nome).join(", ")}).` : ""
          }`
    );
    setDetalhesSorteio(data.detalhes?.length > 0 ? data.detalhes : null);
    load();
  }

  async function sortearNovamenteSetor(setor: string) {
    if (
      !confirm(
        `Sortear a folga semanal de TODO MUNDO da ${setor} de novo esse mês? Isso substitui o dia de quem já tem um definido nesse setor — pensado pro sorteio mensal depois que abrirem todos os dias.`
      )
    ) {
      return;
    }
    setSorteandoSetor(setor);
    setResultadoSorteioSetor((prev) => ({ ...prev, [setor]: "" }));
    setDetalhesSorteioSetor((prev) => ({ ...prev, [setor]: [] }));
    const res = await fetch("/api/admin/employees/sortear-folga-semanal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sector: setor, sobrescrever: true }),
    });
    setSorteandoSetor(null);
    const data = await res.json();
    if (!res.ok) {
      setResultadoSorteioSetor((prev) => ({ ...prev, [setor]: data.error ?? "Não foi possível sortear." }));
      return;
    }
    setResultadoSorteioSetor((prev) => ({
      ...prev,
      [setor]: `${data.atribuidos} sorteados.${
        data.erros?.length > 0 ? ` ${data.erros.length} com erro (${data.erros.map((e: any) => e.nome).join(", ")}).` : ""
      }`,
    }));
    setDetalhesSorteioSetor((prev) => ({ ...prev, [setor]: data.detalhes ?? [] }));
    load();
  }

  const porSetor = new Map<string, Map<string, Employee[]>>();
  for (const emp of employees) {
    const principal = emp.functions.find((f) => f.role === "PRINCIPAL")?.jobFunction;
    const setor = principal?.sector ?? "Sem setor";
    const praca = principal?.name ?? "Sem praça";
    const porPraca = porSetor.get(setor) ?? new Map<string, Employee[]>();
    const lista = porPraca.get(praca) ?? [];
    lista.push(emp);
    porPraca.set(praca, lista);
    porSetor.set(setor, porPraca);
  }

  return (
    <div className="max-w-2xl">
      <h1 className="mb-1 font-display text-2xl font-semibold text-vinho-500">Folga semanal</h1>
      <p className="mb-4 text-sm text-carvao-500">
        O dia fixo de folga semanal de cada funcionário — separado do domingo do mês. Só a Direção
        define ou muda isso.
      </p>

      <div className="card mb-4">
        <button onClick={sortear} disabled={sorteando} className="btn-secondary w-full text-sm">
          {sorteando ? "Sorteando…" : "Sortear folga semanal (quem falta)"}
        </button>
        {resultadoSorteio && <p className="mt-2 text-sm text-carvao-700">{resultadoSorteio}</p>}
        {detalhesSorteio && (
          <div className="mt-2 space-y-1">
            {detalhesSorteio.map((d) => (
              <p key={d.employeeId} className="text-sm text-carvao-700">
                {d.nome} — {DIAS_SEMANA_LABEL[d.weeklyDayOff]}
              </p>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-4">
        {Array.from(porSetor.entries()).map(([setor, porPraca]) => {
          const temFechamentoFixo = fechamentos[setor] != null;
          const algueDoSetorComFolga = Array.from(porPraca.values()).flat().some((e) => e.weeklyDayOff !== null);
          return (
          <div key={setor} className="card">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">{setor}</p>
              <button
                type="button"
                onClick={() => sortearNovamenteSetor(setor)}
                disabled={sorteandoSetor === setor}
                className="text-xs font-semibold text-vinho-500 hover:underline"
              >
                {sorteandoSetor === setor ? "Sorteando…" : "Sortear de novo esse mês"}
              </button>
            </div>
            {resultadoSorteioSetor[setor] && (
              <p className="mb-2 text-xs text-carvao-700">{resultadoSorteioSetor[setor]}</p>
            )}
            {detalhesSorteioSetor[setor]?.length > 0 && (
              <div className="mb-2 space-y-0.5">
                {detalhesSorteioSetor[setor].map((d) => (
                  <p key={d.employeeId} className="text-xs text-carvao-700">
                    {d.nome} — {DIAS_SEMANA_LABEL[d.weeklyDayOff]}
                  </p>
                ))}
              </div>
            )}
            {algueDoSetorComFolga && (
              <div className="mb-3 rounded-card border border-crosta-200 bg-crosta-50 p-2">
                <p className="text-xs text-carvao-700">
                  {temFechamentoFixo
                    ? 'Esse setor ainda folga junto no dia de fechamento fixo (Configurações), mas tem gente com folga semanal individual definida abaixo — isso não deveria acontecer nesse modelo. Se foi um sorteio feito sem querer, pode zerar tudo de uma vez.'
                    : "Tem gente desse setor com folga semanal individual definida abaixo. Se quiser tirar o dia de todo mundo de uma vez (ex: pra voltar pro fechamento fixo da loja), use o botão abaixo."}
                </p>
                <button
                  type="button"
                  onClick={() => limparSetor(setor)}
                  disabled={limpandoSetor === setor}
                  className="mt-2 text-xs font-semibold text-vinho-500 hover:underline"
                >
                  {limpandoSetor === setor ? "Zerando…" : "Zerar folga semanal individual do setor"}
                </button>
                {resultadoLimpeza[setor] && (
                  <p className="mt-1 text-xs text-carvao-700">{resultadoLimpeza[setor]}</p>
                )}
              </div>
            )}
            <div className="space-y-3 border-l-2 border-crosta-100 pl-2">
              {Array.from(porPraca.entries()).map(([praca, emps]) => (
                <div key={praca}>
                  <p className="mb-1 text-[11px] font-semibold text-carvao-500">{praca}</p>
                  <div className="space-y-2">
                    {emps.map((emp) => (
                      <div key={emp.id} className="flex items-center gap-2">
                        <p className="flex-1 text-sm text-carvao-900">{emp.fullName}</p>
                        <select
                          className="field-input w-36 py-1.5 text-sm"
                          value={emp.weeklyDayOff ?? ""}
                          disabled={salvandoId === emp.id}
                          onChange={(e) => alterar(emp.id, e.target.value)}
                        >
                          <option value="">Nenhuma</option>
                          {DIAS_SEMANA_LABEL.map((label, i) => (
                            <option key={i} value={i}>
                              {label}
                            </option>
                          ))}
                        </select>
                        {salvoId === emp.id && <span className="text-xs font-semibold text-oliva-500">Salvo!</span>}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
          );
        })}
        {employees.length === 0 && <p className="text-sm text-carvao-500">Nenhum funcionário ativo.</p>}
      </div>
    </div>
  );
}
