"use client";

import { useEffect, useState } from "react";
import { formatBRL } from "@/lib/money";

type Bairro = { id: string; name: string; aliases: string[]; internalFeeCents: number; active: boolean };
type Hist = { id: string; feeCents: number; changedAt: string };

export default function BairrosPage() {
  const [lista, setLista] = useState<Bairro[]>([]);
  const [q, setQ] = useState("");
  const [nivel, setNivel] = useState<string | null>(null);
  const [novo, setNovo] = useState({ name: "", aliases: "", fee: "" });
  const [editando, setEditando] = useState<{ id: string; fee: string } | null>(null);
  const [historico, setHistorico] = useState<{ id: string; itens: Hist[] } | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const admin = nivel === "ADMIN";

  async function load(busca = q) {
    const params = new URLSearchParams();
    if (busca.trim()) params.set("q", busca);
    if (admin) params.set("todos", "1");
    setLista(await fetch(`/api/delivery/bairros?${params}`).then((r) => r.json()));
  }
  useEffect(() => {
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level));
  }, []);
  useEffect(() => {
    load(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, nivel]);

  async function enviar(url: string, method: string, body: unknown) {
    setErro(null);
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) {
      setErro((await res.json().catch(() => null))?.message ?? "Não foi possível salvar.");
      return false;
    }
    load();
    return true;
  }

  async function adicionar(e: React.FormEvent) {
    e.preventDefault();
    const ok = await enviar("/api/delivery/bairros", "POST", {
      name: novo.name, fee: novo.fee, aliases: novo.aliases.split(",").map((a) => a.trim()).filter(Boolean),
    });
    if (ok) setNovo({ name: "", aliases: "", fee: "" });
  }

  async function salvarTaxa(id: string) {
    if (!editando) return;
    if (await enviar(`/api/delivery/bairros/${id}`, "PATCH", { fee: editando.fee })) setEditando(null);
  }

  async function verHistorico(id: string) {
    if (historico?.id === id) return setHistorico(null);
    setHistorico({ id, itens: await fetch(`/api/delivery/bairros/${id}`).then((r) => r.json()) });
  }

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-semibold text-vinho-500">Bairros e taxas</h1>
      <p className="text-sm text-carvao-500">
        Taxa interna paga ao motoboy — independente do valor que aparece no iFood.
        {!admin && " Só a Administração altera esta tabela."}
      </p>

      <input className="field-input" placeholder="Buscar bairro (aceita sem acento e abreviações)…" value={q} onChange={(e) => setQ(e.target.value)} />

      {admin && (
        <form onSubmit={adicionar} className="card space-y-2">
          <p className="text-sm font-semibold text-carvao-900">Novo bairro</p>
          <div className="grid grid-cols-2 gap-2">
            <input className="field-input" placeholder="Nome" value={novo.name} onChange={(e) => setNovo({ ...novo, name: e.target.value })} required />
            <input className="field-input" inputMode="decimal" placeholder="Taxa (ex: 8,00)" value={novo.fee} onChange={(e) => setNovo({ ...novo, fee: e.target.value })} required />
          </div>
          <input className="field-input" placeholder="Outros nomes, separados por vírgula (opcional)" value={novo.aliases} onChange={(e) => setNovo({ ...novo, aliases: e.target.value })} />
          <button className="btn-primary w-full text-sm">Adicionar</button>
        </form>
      )}
      {erro && <p className="text-sm text-vinho-500">{erro}</p>}

      <div className="space-y-2">
        {lista.length === 0 && <p className="text-sm text-carvao-500">{q ? "Nenhum bairro encontrado." : "Nenhum bairro cadastrado ainda."}</p>}
        {lista.map((b) => (
          <div key={b.id} className={`card ${b.active ? "" : "opacity-60"}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-carvao-900">{b.name}{!b.active && " (inativo)"}</p>
                {b.aliases.length > 0 && <p className="text-xs text-carvao-500">Também: {b.aliases.join(", ")}</p>}
              </div>
              {editando?.id === b.id ? (
                <div className="flex gap-1">
                  <input className="field-input w-20 py-1 text-sm" inputMode="decimal" value={editando.fee} onChange={(e) => setEditando({ id: b.id, fee: e.target.value })} />
                  <button onClick={() => salvarTaxa(b.id)} className="btn-primary px-2 py-1 text-xs">OK</button>
                </div>
              ) : (
                <p className="font-display text-lg font-semibold text-vinho-500">{formatBRL(b.internalFeeCents)}</p>
              )}
            </div>
            <div className="mt-2 flex gap-3 text-xs font-semibold">
              <button onClick={() => verHistorico(b.id)} className="text-carvao-700 hover:underline">Histórico</button>
              {admin && <button onClick={() => setEditando({ id: b.id, fee: (b.internalFeeCents / 100).toFixed(2).replace(".", ",") })} className="text-carvao-700 hover:underline">Alterar taxa</button>}
              {admin && <button onClick={() => enviar(`/api/delivery/bairros/${b.id}`, "PATCH", { active: !b.active })} className="text-vinho-500 hover:underline">{b.active ? "Inativar" : "Reativar"}</button>}
            </div>
            {historico?.id === b.id && (
              <ul className="mt-2 space-y-0.5 border-t border-carvao-100 pt-2 text-xs text-carvao-500">
                {historico.itens.map((h) => (
                  <li key={h.id}>{new Date(h.changedAt).toLocaleDateString("pt-BR")} — {formatBRL(h.feeCents)}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
