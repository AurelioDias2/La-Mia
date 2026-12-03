"use client";

import { confirmarAcao, avisar } from "@/lib/dialogo";
import { useEffect, useState } from "react";
import { AdicionalForm, ExtraDirecaoForm } from "@/components/OcorrenciaForms";

type Motoboy = {
  id: string; fullName: string; nickname: string | null; phone: string | null; modality: "FIXO" | "EXTRA";
  active: boolean; notes: string | null; pixKeyType: string | null; pixKey: string | null; pixHolderName: string | null; pixPendingReview: boolean; semMovimento?: boolean;
};
const vazio = { fullName: "", nickname: "", phone: "", modality: "FIXO", notes: "", pixKeyType: "", pixKey: "", pixHolderName: "" };

export default function MotoboysPage() {
  const [lista, setLista] = useState<Motoboy[]>([]);
  const [nivel, setNivel] = useState<string | null>(null);
  const [form, setForm] = useState<typeof vazio | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nomeRapido, setNomeRapido] = useState("");
  const [adicionalDe, setAdicionalDe] = useState<string | null>(null);

  // Cadastro rápido: só o nome. Pix, WhatsApp etc. dá pra completar depois em "Editar".
  async function cadastroRapido(e: React.FormEvent) {
    e.preventDefault();
    if (busy || nomeRapido.trim().length < 2) return;
    setBusy(true);
    setErro(null);
    const res = await fetch("/api/delivery/motoboys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fullName: nomeRapido.trim() }) });
    setBusy(false);
    if (!res.ok) return setErro((await res.json().catch(() => null))?.message ?? "Não foi possível cadastrar.");
    setNomeRapido("");
    load();
  }

  async function load() {
    setLista(await fetch("/api/delivery/motoboys").then((r) => r.json()));
  }
  useEffect(() => {
    load();
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level));
  }, []);

  function abrirForm(m?: Motoboy) {
    setErro(null);
    setEditId(m?.id ?? null);
    setForm(m ? {
      fullName: m.fullName, nickname: m.nickname ?? "", phone: m.phone ?? "", modality: m.modality, notes: m.notes ?? "",
      pixKeyType: m.pixKeyType ?? "", pixKey: m.pixKey ?? "", pixHolderName: m.pixHolderName ?? "",
    } : { ...vazio });
  }

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!form || busy) return;
    setBusy(true);
    setErro(null);
    const body = { ...form, pixKeyType: form.pixKeyType || null };
    const res = await fetch(editId ? `/api/delivery/motoboys/${editId}` : "/api/delivery/motoboys", {
      method: editId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok) return setErro((await res.json().catch(() => null))?.message ?? "Não foi possível salvar.");
    setForm(null);
    load();
  }

  async function alternarAtivo(m: Motoboy) {
    const acao = m.active ? "Inativar" : "Reativar";
    if (!await confirmarAcao(`${acao} ${m.nickname || m.fullName}? ${m.active ? "O histórico financeiro é preservado." : ""}`)) return;
    await fetch(`/api/delivery/motoboys/${m.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active: !m.active }) });
    load();
  }

  async function excluir(m: Motoboy) {
    if (!await confirmarAcao(`Excluir ${m.nickname || m.fullName}?\n\nEle não tem nenhuma entrega nem lançamento, então some da lista de vez. Use só para cadastro repetido.`, { botao: "Excluir", perigo: true })) return;
    const res = await fetch(`/api/delivery/motoboys/${m.id}`, { method: "DELETE" });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível excluir.");
    load();
  }

  async function aprovarPix(m: Motoboy) {
    if (!await confirmarAcao(`Confirmar que a nova chave Pix de ${m.fullName} está correta?`)) return;
    await fetch(`/api/delivery/motoboys/${m.id}/aprovar-pix`, { method: "POST" });
    load();
  }

  const set = (k: keyof typeof vazio) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => (f ? { ...f, [k]: e.target.value } : f));

  if (adicionalDe && nivel === "ADMIN") return <ExtraDirecaoForm motoboys={lista.filter((x) => x.active)} motoboyId={adicionalDe} onDone={() => setAdicionalDe(null)} onCancel={() => setAdicionalDe(null)} />;
  if (adicionalDe) return <AdicionalForm motoboys={lista.filter((x) => x.active)} motoboyId={adicionalDe} onDone={() => setAdicionalDe(null)} onCancel={() => setAdicionalDe(null)} />;

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-semibold text-vinho-500">Motoboys</h1>

      {!form && (
        <form onSubmit={cadastroRapido} className="card space-y-2">
          <label className="field-label">Cadastrar motoboy (só o nome)</label>
          <div className="flex gap-2">
            <input className="field-input flex-1" value={nomeRapido} onChange={(e) => setNomeRapido(e.target.value)} placeholder="Nome do motoboy" />
            <button type="submit" disabled={busy || nomeRapido.trim().length < 2} className="btn-primary px-4 text-sm">Adicionar</button>
          </div>
          {erro && <p className="text-sm text-vinho-500">{erro}</p>}
          <button type="button" onClick={() => abrirForm()} className="text-xs font-semibold text-carvao-500 hover:underline">Cadastro completo (Pix, WhatsApp…)</button>
        </form>
      )}

      {form && (
        <form onSubmit={salvar} className="card space-y-3">
          <p className="font-semibold text-carvao-900">{editId ? "Editar motoboy" : "Novo motoboy"}</p>
          <div><label className="field-label">Nome completo</label><input className="field-input" value={form.fullName} onChange={set("fullName")} required /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><label className="field-label">Apelido na loja</label><input className="field-input" value={form.nickname} onChange={set("nickname")} /></div>
            <div><label className="field-label">WhatsApp</label><input className="field-input" inputMode="tel" value={form.phone} onChange={set("phone")} /></div>
          </div>
          <div>
            <label className="field-label">Modalidade</label>
            <select className="field-input" value={form.modality} onChange={set("modality")}>
              <option value="FIXO">Fixo</option><option value="EXTRA">Extra</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="field-label">Tipo da chave Pix</label>
              <select className="field-input" value={form.pixKeyType} onChange={set("pixKeyType")}>
                <option value="">—</option><option value="CPF">CPF</option><option value="CNPJ">CNPJ</option>
                <option value="TELEFONE">Telefone</option><option value="EMAIL">E-mail</option><option value="ALEATORIA">Aleatória</option>
              </select>
            </div>
            <div><label className="field-label">Chave Pix</label><input className="field-input" value={form.pixKey} onChange={set("pixKey")} /></div>
          </div>
          <div><label className="field-label">Titular da conta</label><input className="field-input" value={form.pixHolderName} onChange={set("pixHolderName")} /></div>
          {editId && <p className="text-xs text-carvao-500">Mudar a chave Pix deixa o cadastro aguardando conferência da Administração antes de qualquer pagamento.</p>}
          <div><label className="field-label">Observações</label><textarea className="field-input" rows={2} value={form.notes} onChange={set("notes")} /></div>
          {erro && <p className="text-sm text-vinho-500">{erro}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="btn-primary flex-1">{busy ? "Salvando…" : "Salvar"}</button>
            <button type="button" onClick={() => setForm(null)} className="btn-secondary flex-1">Cancelar</button>
          </div>
        </form>
      )}

      <div className="space-y-2">
        {lista.length === 0 && <p className="text-sm text-carvao-500">Nenhum motoboy cadastrado ainda.</p>}
        {lista.map((m) => (
          <div key={m.id} className={`card ${m.active ? "" : "opacity-60"}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-carvao-900">{m.nickname || m.fullName}</p>
                {m.nickname && <p className="text-xs text-carvao-500">{m.fullName}</p>}
                <p className="text-xs text-carvao-500">
                  {m.modality === "EXTRA" ? "Extra" : "Fixo"}{m.phone && ` · ${m.phone}`}
                  {m.pixKey && ` · Pix ${m.pixKeyType?.toLowerCase() ?? ""}: ${m.pixKey}`}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {!m.active && <span className="pill bg-carvao-100 text-carvao-500">Inativo</span>}
                {m.pixPendingReview && <span className="pill bg-crosta-100 text-crosta-600">Pix em conferência</span>}
              </div>
            </div>
            <div className="mt-2 flex gap-3 text-xs font-semibold">
              <button onClick={() => abrirForm(m)} className="text-carvao-700 hover:underline">Editar</button>
              {m.active && <button onClick={() => setAdicionalDe(m.id)} className="text-crosta-600 hover:underline">{nivel === "ADMIN" ? "Acrescentar valor extra" : "Pedir adicional"}</button>}
              {nivel === "ADMIN" && <button onClick={() => alternarAtivo(m)} className="text-vinho-500 hover:underline">{m.active ? "Inativar" : "Reativar"}</button>}
              {nivel === "ADMIN" && m.semMovimento && <button onClick={() => excluir(m)} className="text-vinho-500 hover:underline">Excluir (sem lançamentos)</button>}
              {nivel === "ADMIN" && m.pixPendingReview && <button onClick={() => aprovarPix(m)} className="text-oliva-500 hover:underline">Aprovar Pix</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
