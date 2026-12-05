"use client";

import { useState } from "react";
import { horariosPermitidos, type ConfigRegras } from "@/lib/enc-regras";
import { dataDeIso, lerHorario } from "@/lib/enc-tempo";
import { cx, inputCls, relogio } from "@/components/enc/ui";

/** Lista de horários permitidos para o dia; "outro horário" é livre, mas a tela avisa que depende de autorização. */
export function HorarioSelect({ regras, dataIso, valor, onChange, erro }: { regras: ConfigRegras; dataIso: string | null; valor: number | null; onChange: (m: number | null) => void; erro?: boolean }) {
  const lista = dataIso ? horariosPermitidos(regras, dataDeIso(dataIso)) : [];
  const fora = valor !== null && !lista.includes(valor);
  const [livre, setLivre] = useState(fora);
  if (!dataIso || lista.length === 0 || livre) {
    return (
      <div className="space-y-1">
        <input className={cx(inputCls, erro && "border-red-400")} type="time" value={valor === null ? "" : relogio(valor)} onChange={(e) => onChange(e.target.value ? lerHorario(e.target.value) : null)} />
        {lista.length > 0 && <button type="button" className="text-xs font-semibold text-[#651D35] underline" onClick={() => { setLivre(false); onChange(null); }}>Escolher da lista de horários permitidos</button>}
        {lista.length === 0 && dataIso && <p className="text-xs text-amber-700">Esse dia não tem horários de retirada liberados.</p>}
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <select className={cx(inputCls, erro && "border-red-400")} value={valor === null ? "" : String(valor)} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">Escolha o horário…</option>
        {lista.map((m) => <option key={m} value={m}>{relogio(m)}</option>)}
      </select>
      <button type="button" className="text-xs font-semibold text-gray-600 underline" onClick={() => setLivre(true)}>Cliente pediu outro horário</button>
    </div>
  );
}
