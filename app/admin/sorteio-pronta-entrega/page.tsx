"use client";

import { useEffect, useMemo, useState } from "react";
import { distribuirBalanceado } from "@/lib/sorteio";
import { DIAS_SEMANA_LABEL } from "@/lib/dias-semana";

type Employee = {
  id: string;
  fullName: string;
  weeklyDayOff: number | null;
  functions: { role: "PRINCIPAL" | "SECUNDARIA"; jobFunction: { id: string; name: string; sector: string } }[];
};

// Simulação pensada pra quando a Pronta Entrega passar a abrir todos os
// dias da semana ("segunda a segunda"): cada pessoa folga 1 dia fixo, mas
// só entre segunda e sexta — sábado e domingo continuam sempre com equipe
// completa, são os dias de maior movimento (mesma lógica já usada pra
// bloquear compensatória nesses dias).
const DIAS_SIMULACAO = [1, 2, 3, 4, 5];

const MESES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];
const DIAS_SEMANA_CURTO = ["D", "S", "T", "Q", "Q", "S", "S"];

function primeiroNome(nomeCompleto: string): string {
  return nomeCompleto.trim().split(/\s+/)[0];
}

function juntarNomes(nomes: string[]): string {
  if (nomes.length === 1) return nomes[0];
  if (nomes.length === 2) return `${nomes[0]} e ${nomes[1]}`;
  return `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

export default function SorteioProntaEntregaPage() {
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [assignments, setAssignments] = useState<Map<string, number> | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [atribuindo, setAtribuindo] = useState(false);
  const [resultadoAtribuicao, setResultadoAtribuicao] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);

  async function load() {
    const res = await fetch("/api/employees?status=ATIVO");
    const data = (await res.json()) as Employee[];
    setEmployees(
      data.filter((e) => e.functions.some((f) => f.role === "PRINCIPAL" && f.jobFunction.sector === "Pronta Entrega"))
    );
  }

  useEffect(() => {
    load();
  }, []);

  const porPraca = useMemo(() => {
    const mapa = new Map<string, Employee[]>();
    for (const e of employees) {
      const praca = e.functions.find((f) => f.role === "PRINCIPAL")?.jobFunction.name ?? "Sem praça";
      const lista = mapa.get(praca) ?? [];
      lista.push(e);
      mapa.set(praca, lista);
    }
    return mapa;
  }, [employees]);

  function alterarManual(employeeId: string, weekday: number) {
    setAssignments((prev) => {
      const novo = new Map(prev ?? []);
      novo.set(employeeId, weekday);
      return novo;
    });
  }

  function sortear() {
    const pessoas = employees
      .map((e) => ({ id: e.id, jobFunctionId: e.functions.find((f) => f.role === "PRINCIPAL")?.jobFunction.id ?? "" }))
      .filter((p) => p.jobFunctionId);
    const slots = DIAS_SIMULACAO.map(String);
    const escolhas = distribuirBalanceado(pessoas, slots, new Map(), new Map());
    const mapa = new Map<string, number>();
    for (const [id, slot] of escolhas) mapa.set(id, Number(slot));
    setAssignments(mapa);
    setSelectedDate(null);
    setResultadoAtribuicao(null);
    setCopiado(false);
  }

  async function atribuir() {
    if (!assignments || assignments.size === 0) return;
    if (
      !confirm(
        `Atribuir essa simulação pra valer? Isso muda a folga semanal fixa de ${assignments.size} pessoa${assignments.size > 1 ? "s" : ""} da Pronta Entrega no sistema de verdade — passa a valer em todo o calendário principal a partir de agora.`
      )
    ) {
      return;
    }
    setAtribuindo(true);
    setResultadoAtribuicao(null);
    const body = {
      assignments: Array.from(assignments.entries()).map(([employeeId, weeklyDayOff]) => ({ employeeId, weeklyDayOff })),
      origem: "sorteio_pronta_entrega",
    };
    const res = await fetch("/api/admin/employees/atribuir-folga-semanal-lote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setAtribuindo(false);
    const data = await res.json();
    if (!res.ok) {
      setResultadoAtribuicao(data.error ?? "Não foi possível atribuir.");
      return;
    }
    setResultadoAtribuicao(
      `${data.atribuidos} pessoa${data.atribuidos === 1 ? "" : "s"} atualizada${data.atribuidos === 1 ? "" : "s"} no calendário principal.${
        data.erros?.length > 0 ? ` ${data.erros.length} com erro (${data.erros.map((e: any) => e.nome).join(", ")}).` : ""
      }`
    );
    load();
  }

  const [year, m] = month.split("-").map(Number);
  const firstWeekday = new Date(Date.UTC(year, m - 1, 1)).getUTCDay();
  const monthLabel = `${MESES[m - 1]} de ${year}`;
  const daysInMonth = new Date(Date.UTC(year, m, 0)).getUTCDate();

  const nomes = new Map(employees.map((e) => [e.id, e.fullName]));
  const pracaPorEmployee = new Map(
    employees.map((e) => [e.id, e.functions.find((f) => f.role === "PRINCIPAL")?.jobFunction.name ?? "—"])
  );

  // Expande a simulação (pessoa -> dia da semana) pras datas de verdade
  // desse mês, só entre segunda e sexta.
  const entriesPorDia = new Map<string, { nome: string; praca: string }[]>();
  if (assignments) {
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${year}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const weekday = new Date(Date.UTC(year, m - 1, day)).getUTCDay();
      if (!DIAS_SIMULACAO.includes(weekday)) continue;
      for (const [employeeId, dia] of assignments) {
        if (dia === weekday) {
          const lista = entriesPorDia.get(iso) ?? [];
          lista.push({ nome: nomes.get(employeeId) ?? employeeId, praca: pracaPorEmployee.get(employeeId) ?? "—" });
          entriesPorDia.set(iso, lista);
        }
      }
    }
  }

  const cells: (string | null)[] = [];
  for (let i = 0; i < firstWeekday; i++) cells.push(null);
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(`${year}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  }

  function gerarListaCopia(): string {
    if (!assignments) return "";
    const linhas: string[] = [];
    for (const iso of Array.from(entriesPorDia.keys()).sort()) {
      const [, mm, dd] = iso.split("-");
      const weekday = new Date(`${iso}T00:00:00.000Z`).getUTCDay();
      const nomesDoDia = entriesPorDia.get(iso)!.map((e) => primeiroNome(e.nome));
      linhas.push(`${dd}/${mm} (${DIAS_SEMANA_LABEL[weekday].toLowerCase()}) ${juntarNomes(nomesDoDia)} folga semanal`);
    }
    return `Simulação de folga semanal — Pronta Entrega — ${monthLabel}:\n\n${linhas.join("\n")}`;
  }

  async function copiar() {
    const texto = gerarListaCopia();
    if (!texto) return;
    await navigator.clipboard.writeText(texto);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  }

  const selectedEntries = selectedDate ? (entriesPorDia.get(selectedDate) ?? []) : [];

  return (
    <div className="max-w-2xl">
      <h1 className="mb-1 font-display text-2xl font-semibold text-vinho-500">Sorteio Pronta Entrega</h1>
      <p className="mb-4 text-sm text-carvao-500">
        Simulação pra planejar a escala de quando a Pronta Entrega passar a abrir todos os dias — só
        um rascunho, não muda nada de verdade até você clicar em "Atribuir". A folga de cada pessoa
        cai entre segunda e sexta (sábado e domingo continuam sempre com equipe completa).
      </p>

      <div className="card mb-4 space-y-2">
        <p className="text-xs text-carvao-500">
          Sorteia automático, ou escolhe o dia de cada pessoa aqui embaixo na mão — os dois jeitos só
          viram real quando você clicar em "Atribuir".
        </p>
        <div className="space-y-3 border-l-2 border-crosta-100 pl-2">
          {Array.from(porPraca.entries()).map(([praca, emps]) => (
            <div key={praca}>
              <p className="mb-1 text-[11px] font-semibold text-carvao-500">{praca}</p>
              <div className="space-y-1.5">
                {emps.map((e) => (
                  <div key={e.id} className="flex items-center gap-2">
                    <p className="flex-1 text-sm text-carvao-700">{e.fullName}</p>
                    <select
                      className="field-input w-36 py-1.5 text-sm"
                      value={assignments?.get(e.id) ?? ""}
                      onChange={(ev) => alterarManual(e.id, Number(ev.target.value))}
                    >
                      <option value="" disabled>
                        Escolher
                      </option>
                      {DIAS_SIMULACAO.map((dia) => (
                        <option key={dia} value={dia}>
                          {DIAS_SEMANA_LABEL[dia]}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {employees.length === 0 && (
            <p className="text-sm text-carvao-500">Nenhum funcionário ativo na Pronta Entrega.</p>
          )}
        </div>
        <button onClick={sortear} disabled={employees.length === 0} className="btn-primary w-full text-sm">
          {assignments ? "Sortear de novo (substitui as escolhas manuais)" : "Sortear"}
        </button>
      </div>

      {assignments && (
        <>
          <div className="card mb-4">
            <div className="mb-3 flex items-center justify-between">
              <button
                className="btn-secondary px-3 py-1.5 text-xs"
                onClick={() => {
                  const prev = new Date(Date.UTC(year, m - 2, 1));
                  setMonth(`${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}`);
                }}
              >
                ← Anterior
              </button>
              <p className="font-display font-semibold text-carvao-900">{monthLabel}</p>
              <button
                className="btn-secondary px-3 py-1.5 text-xs"
                onClick={() => {
                  const next = new Date(Date.UTC(year, m, 1));
                  setMonth(`${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`);
                }}
              >
                Próximo →
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center">
              {DIAS_SEMANA_CURTO.map((d, i) => (
                <div key={i} className="py-1 text-xs font-semibold uppercase text-carvao-500">
                  {d}
                </div>
              ))}
              {cells.map((iso, i) => {
                if (!iso) return <div key={i} />;
                const dayNum = Number(iso.slice(-2));
                const dayEntries = entriesPorDia.get(iso) ?? [];
                const isSelected = selectedDate === iso;
                return (
                  <button
                    key={i}
                    onClick={() => setSelectedDate(isSelected ? null : iso)}
                    className={`relative aspect-square rounded-card border text-sm font-semibold transition ${
                      isSelected
                        ? "border-vinho-500 bg-vinho-500 text-white"
                        : dayEntries.length > 0
                          ? "border-oliva-400 bg-oliva-50 text-carvao-900 hover:bg-oliva-100"
                          : "border-carvao-100 bg-white text-carvao-400"
                    }`}
                  >
                    {dayNum}
                    {dayEntries.length > 0 && (
                      <span
                        className={`absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-0.5 text-[10px] font-bold ${
                          isSelected ? "bg-white text-vinho-500" : "bg-oliva-500 text-white"
                        }`}
                      >
                        {dayEntries.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {selectedDate && (
              <div className="mt-4 space-y-1">
                <p className="text-sm font-semibold text-carvao-900">
                  {Number(selectedDate.slice(-2))} de {MESES[m - 1]}
                </p>
                {selectedEntries.length === 0 && <p className="text-sm text-carvao-500">Ninguém folgando nesse dia.</p>}
                {selectedEntries.map((e, i) => (
                  <p key={i} className="text-sm text-carvao-700">
                    {e.nome} <span className="text-carvao-500">· {e.praca}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          <div className="card mb-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-carvao-500">
              Lista completa — {monthLabel}
            </p>
            <pre className="whitespace-pre-wrap font-sans text-sm text-carvao-900">{gerarListaCopia()}</pre>
          </div>

          <div className="space-y-2">
            <button onClick={atribuir} disabled={atribuindo} className="btn-primary w-full">
              {atribuindo ? "Atribuindo…" : "Atribuir pro calendário principal"}
            </button>
            {resultadoAtribuicao && <p className="text-sm text-carvao-700">{resultadoAtribuicao}</p>}
            <button onClick={copiar} className="btn-secondary w-full text-sm">
              {copiado ? "Copiado!" : "Copiar lista pra enviar no WhatsApp"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
