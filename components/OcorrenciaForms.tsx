"use client";

import { useState } from "react";
import { PhotoCapture } from "@/components/PhotoCapture";
import { MOTIVOS_RETORNO, MOTIVOS_TAXA_EXTRA, ORIGENS_PEDIDO } from "@/lib/delivery-labels";

type Motoboy = { id: string; fullName: string; nickname: string | null };
const nomeMoto = (m: Motoboy) => m.nickname || m.fullName;

async function enviar(url: string, body: unknown): Promise<string | null> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return res.ok ? null : ((await res.json().catch(() => null))?.message ?? "Não foi possível registrar.");
}

export function RetornoForm({
  motoboys, incidentes, onDone, onCancel,
}: {
  motoboys: Motoboy[];
  /** Pedidos errados de hoje ainda sem retorno lançado (pra vincular e não somar duas vezes). */
  incidentes: { id: string; label: string }[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [f, setF] = useState({ motoboyId: "", reason: "", orderNumber: "", origin: "", neighborhoodRaw: "", amount: "", description: "", involvedName: "", incidentId: "" });
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const pronto = !!fotoId && !!f.motoboyId && !!f.reason && f.amount.trim().length > 0 && f.description.trim().length >= 5;

  return (
    <form
      className="card space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const m = await enviar("/api/delivery/retornos", { ...f, evidenceId: fotoId, incidentId: f.incidentId || null, origin: f.origin || null });
        setBusy(false);
        if (m) setErro(m);
        else onDone();
      }}
    >
      <p className="font-display text-lg font-semibold text-vinho-500">Retorno de motoboy</p>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="field-label">Motoboy</label>
          <select className="field-input" value={f.motoboyId} onChange={set("motoboyId")} required>
            <option value="">Escolher…</option>
            {motoboys.map((m) => <option key={m.id} value={m.id}>{nomeMoto(m)}</option>)}
          </select>
        </div>
        <div><label className="field-label">Valor adicional (R$)</label><input className="field-input" inputMode="decimal" value={f.amount} onChange={set("amount")} required /></div>
      </div>
      <div>
        <label className="field-label">Motivo do retorno</label>
        <select className="field-input" value={f.reason} onChange={set("reason")} required>
          <option value="">Escolher…</option>
          {Object.entries(MOTIVOS_RETORNO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div><label className="field-label">Nº do pedido</label><input className="field-input" value={f.orderNumber} onChange={set("orderNumber")} /></div>
        <div>
          <label className="field-label">Origem</label>
          <select className="field-input" value={f.origin} onChange={set("origin")}>
            <option value="">—</option>
            {Object.entries(ORIGENS_PEDIDO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
      </div>
      <div><label className="field-label">Bairro</label><input className="field-input" value={f.neighborhoodRaw} onChange={set("neighborhoodRaw")} /></div>
      {incidentes.length > 0 && (
        <div>
          <label className="field-label">Ligado a um pedido errado de hoje? (evita somar duas vezes)</label>
          <select className="field-input" value={f.incidentId} onChange={set("incidentId")}>
            <option value="">Não</option>
            {incidentes.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
          </select>
        </div>
      )}
      <div><label className="field-label">Descreva o que aconteceu</label><textarea className="field-input" rows={2} value={f.description} onChange={set("description")} required /></div>
      <div><label className="field-label">Setor/funcionário envolvido (se houver)</label><input className="field-input" value={f.involvedName} onChange={set("involvedName")} /></div>
      <PhotoCapture kind="RETORNO" label="Foto da comanda ou evidência (obrigatória)" onChange={setFotoId} />
      {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !pronto} className="btn-primary flex-1">{busy ? "Salvando…" : "Registrar retorno"}</button>
        <button type="button" onClick={onCancel} className="btn-secondary flex-1">Cancelar</button>
      </div>
    </form>
  );
}

export function TaxaExtraForm({ motoboys, motoboyId, onDone, onCancel }: { motoboys: Motoboy[]; motoboyId?: string; onDone: () => void; onCancel: () => void }) {
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [f, setF] = useState({ motoboyId: motoboyId ?? "", orderRef: "", reason: "", requested: "", registered: "", description: "" });
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const pronto = !!fotoId && !!f.motoboyId && !!f.reason && f.requested.trim().length > 0 && f.registered.trim().length > 0 && f.description.trim().length >= 5;

  return (
    <form
      className="card space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const m = await enviar("/api/delivery/taxas-extras", { ...f, evidenceId: fotoId });
        setBusy(false);
        if (m) setErro(m);
        else onDone();
      }}
    >
      <p className="font-display text-lg font-semibold text-vinho-500">Taxa extra pedida pelo motoboy</p>
      <p className="text-xs text-carvao-500">Só entra com justificativa e comprovante. Se o valor registrado for diferente do pedido, vai pra conferência.</p>
      <div>
        <label className="field-label">Motoboy</label>
        <select className="field-input" value={f.motoboyId} onChange={set("motoboyId")} required>
          <option value="">Escolher…</option>
          {motoboys.map((m) => <option key={m.id} value={m.id}>{nomeMoto(m)}</option>)}
        </select>
      </div>
      <div>
        <label className="field-label">Motivo da cobrança</label>
        <select className="field-input" value={f.reason} onChange={set("reason")} required>
          <option value="">Escolher…</option>
          {Object.entries(MOTIVOS_TAXA_EXTRA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div><label className="field-label">Valor que o motoboy pediu (R$)</label><input className="field-input" inputMode="decimal" value={f.requested} onChange={set("requested")} required /></div>
        <div><label className="field-label">Valor registrado pra pagar (R$)</label><input className="field-input" inputMode="decimal" value={f.registered} onChange={set("registered")} required /></div>
      </div>
      <div><label className="field-label">Pedido relacionado (opcional)</label><input className="field-input" value={f.orderRef} onChange={set("orderRef")} /></div>
      <div><label className="field-label">Justificativa detalhada</label><textarea className="field-input" rows={2} value={f.description} onChange={set("description")} required /></div>
      <PhotoCapture kind="TAXA_EXTRA" label="Foto ou comprovante (obrigatório)" onChange={setFotoId} />
      {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !pronto} className="btn-primary flex-1">{busy ? "Salvando…" : "Registrar taxa extra"}</button>
        <button type="button" onClick={onCancel} className="btn-secondary flex-1">Cancelar</button>
      </div>
    </form>
  );
}

/**
 * Pedido de adicional do motoboy / entrega divergente. A equipe só PEDE (valor, motivo, justificativa e foto);
 * nada entra no pagamento do motoboy até a Administração liberar em “Solicitações”.
 */
export function AdicionalForm({ motoboys, motoboyId, onDone, onCancel }: { motoboys: Motoboy[]; motoboyId?: string; onDone: () => void; onCancel: () => void }) {
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [f, setF] = useState({ motoboyId: motoboyId ?? "", reason: "", amount: "", orderRef: "", message: "" });
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviado, setEnviado] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const pronto = !!fotoId && !!f.motoboyId && !!f.reason && f.amount.trim().length > 0 && f.message.trim().length >= 5;

  if (enviado) {
    return (
      <div className="card space-y-3 text-center">
        <p className="font-display text-lg font-semibold text-vinho-500">Pedido enviado</p>
        <p className="text-sm text-carvao-700">A Administração vai ver a foto e a justificativa. O valor só entra no pagamento do motoboy se ela liberar. Você acompanha em “Solicitações”.</p>
        <button onClick={onDone} className="btn-primary w-full">Ok</button>
      </div>
    );
  }

  return (
    <form
      className="card space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const m = await enviar("/api/delivery/solicitacoes", {
          kind: "ADICIONAL_MOTOBOY", targetId: f.motoboyId, extraReason: f.reason, requested: f.amount, orderRef: f.orderRef || null, message: f.message, evidenceId: fotoId,
        });
        setBusy(false);
        if (m) setErro(m);
        else setEnviado(true);
      }}
    >
      <p className="font-display text-lg font-semibold text-vinho-500">Pedir adicional do motoboy</p>
      <p className="text-xs text-carvao-500">Para taxa extra ou entrega divergente. Só a Administração libera — enquanto isso, nada muda no pagamento.</p>
      <div>
        <label className="field-label">Motoboy</label>
        <select className="field-input" value={f.motoboyId} onChange={set("motoboyId")} required>
          <option value="">Escolher…</option>
          {motoboys.map((m) => <option key={m.id} value={m.id}>{nomeMoto(m)}</option>)}
        </select>
      </div>
      <div>
        <label className="field-label">Motivo</label>
        <select className="field-input" value={f.reason} onChange={set("reason")} required>
          <option value="">Escolher…</option>
          {Object.entries(MOTIVOS_TAXA_EXTRA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div><label className="field-label">Valor do adicional (R$)</label><input className="field-input" inputMode="decimal" value={f.amount} onChange={set("amount")} required /></div>
        <div><label className="field-label">Pedido (opcional)</label><input className="field-input" value={f.orderRef} onChange={set("orderRef")} /></div>
      </div>
      <div><label className="field-label">Justificativa</label><textarea className="field-input" rows={2} value={f.message} onChange={set("message")} placeholder="Ex: cliente mudou o endereço e o motoboy rodou 4 km a mais" required /></div>
      <PhotoCapture kind="TAXA_EXTRA" label="Foto ou comprovante (obrigatório)" onChange={setFotoId} />
      {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !pronto} className="btn-primary flex-1">{busy ? "Enviando…" : "Enviar pedido"}</button>
        <button type="button" onClick={onCancel} className="btn-secondary flex-1">Cancelar</button>
      </div>
    </form>
  );
}

/** A Direção acrescenta valor extra pro motoboy na hora (ex.: entrega do site com valor divergente). Foto e justificativa são opcionais. */
export function ExtraDirecaoForm({ motoboys, motoboyId, onDone, onCancel }: { motoboys: Motoboy[]; motoboyId?: string; onDone: () => void; onCancel: () => void }) {
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [f, setF] = useState({ motoboyId: motoboyId ?? "", reason: "ENTREGA_DIVERGENTE", amount: "", orderRef: "", description: "" });
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const pronto = !!f.motoboyId && !!f.reason && f.amount.trim().length > 0;

  return (
    <form
      className="card space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const m = await enviar("/api/delivery/taxas-extras/direcao", { ...f, evidenceId: fotoId });
        setBusy(false);
        if (m) setErro(m);
        else onDone();
      }}
    >
      <p className="font-display text-lg font-semibold text-vinho-500">Acrescentar valor extra ao motoboy</p>
      <p className="text-xs text-carvao-500">Lançamento da Direção: entra direto no pagamento de hoje, sem pedido. Foto e justificativa são opcionais.</p>
      <div>
        <label className="field-label">Motoboy</label>
        <select className="field-input" value={f.motoboyId} onChange={set("motoboyId")} required>
          <option value="">Escolher…</option>
          {motoboys.map((m) => <option key={m.id} value={m.id}>{nomeMoto(m)}</option>)}
        </select>
      </div>
      <div>
        <label className="field-label">Motivo</label>
        <select className="field-input" value={f.reason} onChange={set("reason")} required>
          {Object.entries(MOTIVOS_TAXA_EXTRA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div><label className="field-label">Valor a acrescentar (R$)</label><input className="field-input" inputMode="decimal" value={f.amount} onChange={set("amount")} required /></div>
        <div><label className="field-label">Pedido (opcional)</label><input className="field-input" value={f.orderRef} onChange={set("orderRef")} /></div>
      </div>
      <div><label className="field-label">Justificativa (opcional)</label><textarea className="field-input" rows={2} value={f.description} onChange={set("description")} /></div>
      <PhotoCapture kind="TAXA_EXTRA" label="Foto ou comprovante (opcional)" onChange={setFotoId} />
      {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !pronto} className="btn-primary flex-1">{busy ? "Salvando…" : "Acrescentar"}</button>
        <button type="button" onClick={onCancel} className="btn-secondary flex-1">Cancelar</button>
      </div>
    </form>
  );
}
