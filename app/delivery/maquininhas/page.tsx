"use client";

import { useEffect, useState } from "react";

type Maq = {
  id: string; label: string; operator: string | null; serialNumber: string | null; active: boolean; notes: string | null;
  comQuem: { id: string; fullName: string; nickname: string | null; desde: string } | null;
};
type Shift = { id: string; motoboys: { motoboy: { id: string; fullName: string; nickname: string | null } }[] } | null;

export default function MaquininhasPage() {
  const [lista, setLista] = useState<Maq[]>([]);
  const [shift, setShift] = useState<Shift>(null);
  const [novo, setNovo] = useState({ label: "", operator: "", serialNumber: "" });
  const [destino, setDestino] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [nivel, setNivel] = useState<string | null>(null);

  async function load() {
    const [m, s] = await Promise.all([fetch("/api/delivery/maquininhas").then((r) => r.json()), fetch("/api/delivery/expediente").then((r) => r.json())]);
    setLista(m);
    setShift(s);
  }
  useEffect(() => {
    load();
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level));
  }, []);

  async function chamar(url: string, method: string, body?: unknown) {
    setErro(null);
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) {
      setErro((await res.json().catch(() => null))?.message ?? "Não foi possível concluir.");
      return false;
    }
    await load();
    return true;
  }

  async function adicionar(e: React.FormEvent) {
    e.preventDefault();
    if (await chamar("/api/delivery/maquininhas", "POST", novo)) setNovo({ label: "", operator: "", serialNumber: "" });
  }

  const nome = (m: { fullName: string; nickname: string | null }) => m.nickname || m.fullName;

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-semibold text-vinho-500">Maquininhas</h1>
      <p className="text-sm text-carvao-500">
        Registre quem está com cada maquininha. Uma maquininha só fica com um motoboy por vez — pra passar pra outro, use Transferir.
        {!shift && " Abra o expediente pra entregar maquininhas."}
      </p>

      <form onSubmit={adicionar} className="card space-y-2">
        <p className="text-sm font-semibold text-carvao-900">Nova maquininha</p>
        <div className="grid grid-cols-2 gap-2">
          <input className="field-input" placeholder="Apelido (ex: Maq 1)" value={novo.label} onChange={(e) => setNovo({ ...novo, label: e.target.value })} required />
          <input className="field-input" placeholder="Operadora" value={novo.operator} onChange={(e) => setNovo({ ...novo, operator: e.target.value })} />
        </div>
        <input className="field-input" placeholder="Número de série (opcional)" value={novo.serialNumber} onChange={(e) => setNovo({ ...novo, serialNumber: e.target.value })} />
        <button className="btn-primary w-full text-sm">Cadastrar</button>
      </form>
      {erro && <p className="text-sm text-vinho-500">{erro}</p>}

      <div className="space-y-2">
        {lista.length === 0 && <p className="text-sm text-carvao-500">Nenhuma maquininha cadastrada.</p>}
        {lista.map((m) => (
          <div key={m.id} className={`card ${m.active ? "" : "opacity-60"}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-carvao-900">{m.label}{!m.active && " (inativa)"}</p>
                <p className="text-xs text-carvao-500">{[m.operator, m.serialNumber && `série ${m.serialNumber}`].filter(Boolean).join(" · ")}</p>
              </div>
              <span className={`pill ${m.comQuem ? "bg-crosta-100 text-crosta-600" : "bg-oliva-50 text-oliva-500"}`}>
                {m.comQuem ? `Com ${nome(m.comQuem)}` : "Livre"}
              </span>
            </div>

            {m.active && shift && (
              <div className="mt-2 flex gap-2">
                <select className="field-input py-1.5 text-sm" value={destino[m.id] ?? ""} onChange={(e) => setDestino({ ...destino, [m.id]: e.target.value })}>
                  <option value="">{m.comQuem ? "Passar pra…" : "Entregar a…"}</option>
                  {shift.motoboys.filter((x) => x.motoboy.id !== m.comQuem?.id).map((x) => <option key={x.motoboy.id} value={x.motoboy.id}>{nome(x.motoboy)}</option>)}
                </select>
                <button
                  disabled={!destino[m.id]}
                  onClick={() => chamar(`/api/delivery/maquininhas/${m.id}/${m.comQuem ? "transferir" : "entregar"}`, "POST", { motoboyId: destino[m.id] }).then((ok) => ok && setDestino({ ...destino, [m.id]: "" }))}
                  className="btn-primary shrink-0 px-3 py-1.5 text-xs"
                >
                  {m.comQuem ? "Transferir" : "Entregar"}
                </button>
              </div>
            )}
            <div className="mt-2 flex gap-3 text-xs font-semibold">
              {m.comQuem && <button onClick={() => chamar(`/api/delivery/maquininhas/${m.id}/devolver`, "POST")} className="text-carvao-700 hover:underline">Registrar devolução</button>}
              {nivel === "ADMIN" && <button onClick={() => chamar(`/api/delivery/maquininhas/${m.id}`, "PATCH", { active: !m.active })} className="text-vinho-500 hover:underline">{m.active ? "Inativar" : "Reativar"}</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
