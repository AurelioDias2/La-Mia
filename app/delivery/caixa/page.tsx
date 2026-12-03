"use client";

import { pedirTexto, avisar } from "@/lib/dialogo";
import { useEffect, useState } from "react";
import Link from "next/link";
import { PhotoCapture } from "@/components/PhotoCapture";
import { CATEGORIAS_ENTRADA, CATEGORIAS_SAIDA_MANUAL, ROTULO_CATEGORIA, SAIDA_COMUM, ehSaidaExcepcional, mensagemDivergencia } from "@/lib/delivery-labels";
import { formatBRL, parseBRL } from "@/lib/money";
import { pedirCorrecao } from "@/lib/pedir-correcao";

type Mov = {
  id: string; kind: "ENTRADA" | "SAIDA"; category: string; amountCents: number; party: string; reason: string;
  evidenceId: string; status: "ATIVO" | "ESTORNADO"; createdAt: string; reversalReason: string | null; motoboyId: string | null;
  originalAmountCents: number | null; amountChangeReason: string | null;
};
type Caixa = {
  saldo: { aberturaCents: number; entradasCents: number; saidasCents: number; esperadoCents: number };
  expectedOpeningCents: number | null; openingDivergenceNote: string | null; aberturaOriginalCents: number | null; aberturaMotivo: string | null;
  movimentos: Mov[];
  fechamento: { countedCents: number; expectedCents: number; divergenceCents: number; divergenceReason: string | null; closedAt: string; originalCountedCents: number | null; countedChangeReason: string | null } | null;
  motoboys: { id: string; fullName: string; nickname: string | null }[];
} | null;

type Form = null | "ENTRADA" | "SAIDA" | "FECHAR";

export default function CaixaPage() {
  const [caixa, setCaixa] = useState<Caixa | undefined>(undefined);
  const [nivel, setNivel] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(null);
  const [formKey, setFormKey] = useState(0); // zera a foto a cada formulário novo
  const [f, setF] = useState({ category: "", amount: "", party: "", reason: "", motoboyId: "", orderRef: "", divergenceReason: "", notes: "" });
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setCaixa(await fetch("/api/delivery/caixa").then((r) => r.json()));
  }
  useEffect(() => {
    load();
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level));
  }, []);

  function abrirForm(tipo: Form) {
    setForm(tipo);
    setFormKey((k) => k + 1);
    setFotoId(null);
    setErro(null);
    setF({ category: tipo === "SAIDA" ? SAIDA_COMUM : "", amount: "", party: "", reason: "", motoboyId: "", orderRef: "", divergenceReason: "", notes: "" });
  }

  async function enviar(url: string, body: unknown, depois?: () => void) {
    if (busy) return;
    setBusy(true);
    setErro(null);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
    if (!res.ok) return setErro((await res.json().catch(() => null))?.message ?? "Não foi possível salvar.");
    depois?.();
    setForm(null);
    load();
  }

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  // Administração: corrige um valor colocado errado (o original fica guardado no histórico).
  async function corrigirValor(url: string, descricao: string, atualCents: number) {
    const novo = await pedirTexto(`${descricao}\nValor lançado: ${formatBRL(atualCents)}.\n\nQual é o valor certo (R$)?`, { valorInicial: (atualCents / 100).toFixed(2).replace(".", ","), botao: "Continuar" });
    if (!novo?.trim()) return;
    const motivo = await pedirTexto("Por que está corrigindo? (fica registrado)");
    if (!motivo?.trim()) return;
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: novo, reason: motivo }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível corrigir.");
    load();
  }

  async function estornar(m: Mov) {
    const motivo = await pedirTexto(`Estornar ${m.kind === "SAIDA" ? "a saída" : "a entrada"} de ${formatBRL(m.amountCents)}? O lançamento continua guardado. Motivo:`);
    if (!motivo) return;
    const res = await fetch(`/api/delivery/caixa/movimentos/${m.id}/estornar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: motivo }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível estornar.");
    load();
  }

  async function reabrir() {
    const motivo = await pedirTexto("Reabrir o caixa de hoje? O fechamento anterior fica guardado. Motivo:");
    if (!motivo) return;
    const res = await fetch("/api/delivery/caixa/reabrir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: motivo }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível reabrir.");
    load();
  }

  if (caixa === undefined) return <p className="text-carvao-500">Carregando…</p>;
  if (caixa === null) {
    return (
      <div className="card">
        <p className="font-semibold text-carvao-900">Não há expediente aberto hoje.</p>
        <Link href="/delivery/expediente/abrir" className="btn-primary mt-3 block text-center">Abrir expediente</Link>
      </div>
    );
  }

  const fechado = !!caixa.fechamento;
  const contado = parseBRL(f.amount);
  const divFechar = form === "FECHAR" && contado !== null ? contado - caixa.saldo.esperadoCents : 0;
  const nomeMotoboy = (id: string | null) => caixa.motoboys.find((m) => m.id === id);
  const categorias = form === "SAIDA" ? CATEGORIAS_SAIDA_MANUAL : CATEGORIAS_ENTRADA;
  const excecao = form === "SAIDA" && !!f.category && f.category !== SAIDA_COMUM;

  const pronto =
    form === "FECHAR"
      ? !!fotoId && contado !== null && (divFechar === 0 || f.divergenceReason.trim().length >= 5)
      : !!fotoId && !!f.category && contado !== null && contado > 0 && !!f.party.trim() && f.reason.trim().length >= (excecao ? 15 : 5) && (f.category !== "DINHEIRO_MOTOBOY" || !!f.motoboyId);

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-semibold text-vinho-500">Caixa de hoje</h1>

      <div className="card">
        <div className="mb-1 flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Saldo esperado em dinheiro</p>
          <span className={`pill ${fechado ? "bg-carvao-100 text-carvao-500" : "bg-oliva-50 text-oliva-500"}`}>{fechado ? "Fechado" : "Aberto"}</span>
        </div>
        <p className="font-display text-3xl font-semibold text-vinho-500">{formatBRL(caixa.saldo.esperadoCents)}</p>
        <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs text-carvao-500">
          <div>
            <p className="font-semibold text-carvao-900">{formatBRL(caixa.saldo.aberturaCents)}</p>Abertura
            {nivel === "ADMIN" && <button onClick={() => corrigirValor("/api/delivery/caixa/abertura", "Dinheiro da abertura do caixa.", caixa.saldo.aberturaCents)} className="block w-full font-semibold text-vinho-500 hover:underline">Corrigir</button>}
          </div>
          <div><p className="font-semibold text-oliva-500">+ {formatBRL(caixa.saldo.entradasCents)}</p>Entradas</div>
          <div><p className="font-semibold text-vinho-500">− {formatBRL(caixa.saldo.saidasCents)}</p>Saídas</div>
        </div>
        {caixa.aberturaOriginalCents != null && (
          <p className="mt-2 text-xs text-carvao-500">Abertura corrigida pela Administração (era {formatBRL(caixa.aberturaOriginalCents)}): {caixa.aberturaMotivo}</p>
        )}
        {caixa.openingDivergenceNote && (
          <p className="mt-2 rounded-card bg-crosta-50 p-2 text-xs text-carvao-700">
            Abertura diferente do último fechamento ({caixa.expectedOpeningCents !== null && formatBRL(caixa.expectedOpeningCents)}): {caixa.openingDivergenceNote}
          </p>
        )}
      </div>

      {caixa.fechamento && (
        <div className={`card ${caixa.fechamento.divergenceCents !== 0 ? "border-vinho-500" : ""}`}>
          <p className="font-semibold text-carvao-900">Caixa fechado — contado {formatBRL(caixa.fechamento.countedCents)}</p>
          {caixa.fechamento.divergenceCents === 0 ? (
            <p className="text-sm text-oliva-500">Sem divergência.</p>
          ) : (
            <>
              <p className="text-sm font-semibold text-vinho-500">{mensagemDivergencia(caixa.fechamento.divergenceCents, formatBRL)?.replace(" Informe o motivo.", "").replace(" Informe a origem da diferença.", "")}</p>
              <p className="text-xs text-carvao-500">Justificativa: {caixa.fechamento.divergenceReason}</p>
            </>
          )}
          {caixa.fechamento.originalCountedCents != null && <p className="text-xs text-carvao-500">Valor contado corrigido pela Administração (era {formatBRL(caixa.fechamento.originalCountedCents)}): {caixa.fechamento.countedChangeReason}</p>}
          {nivel === "ADMIN" && <button onClick={() => corrigirValor("/api/delivery/caixa/contagem", "Dinheiro contado no fechamento do caixa.", caixa.fechamento!.countedCents)} className="mr-3 mt-2 text-xs font-semibold text-carvao-700 hover:underline">Corrigir valor contado</button>}
          {nivel === "ADMIN" && <button onClick={reabrir} className="mt-2 text-xs font-semibold text-vinho-500 hover:underline">Reabrir caixa (Administração)</button>}
        </div>
      )}

      {!fechado && !form && (
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => abrirForm("ENTRADA")} className="btn-secondary">+ Entrada</button>
          <button onClick={() => abrirForm("SAIDA")} className="btn-secondary">− Saída</button>
          <button onClick={() => abrirForm("FECHAR")} className="btn-primary col-span-2">Fechar caixa</button>
        </div>
      )}

      {form && (
        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (form === "FECHAR") enviar("/api/delivery/caixa/fechar", { counted: f.amount, evidenceId: fotoId, divergenceReason: f.divergenceReason, notes: f.notes });
            else enviar("/api/delivery/caixa/movimentos", { kind: form, category: f.category, amount: f.amount, party: f.party, reason: f.reason, motoboyId: f.motoboyId || null, orderRef: f.orderRef, evidenceId: fotoId });
          }}
        >
          <p className="font-semibold text-carvao-900">{form === "ENTRADA" ? "Entrada de dinheiro" : form === "SAIDA" ? "Saída de dinheiro" : "Fechar o caixa"}</p>

          {form === "SAIDA" && (
            <p className="rounded-card bg-crosta-50 p-2 text-xs text-carvao-700">
              Normalmente a saída do caixa é só pra <b>dar troco</b>. Qualquer outra saída é exceção: escreva o motivo completo e envie o comprovante — ela aparece destacada pra Administração.
            </p>
          )}
          {form !== "FECHAR" && (
            <div>
              <label className="field-label">Tipo</label>
              <select className="field-input" value={f.category} onChange={set("category")} required>
                <option value="">Escolher…</option>
                {Object.entries(categorias).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          )}

          <div>
            <label className="field-label">{form === "FECHAR" ? "Dinheiro contado agora (R$)" : "Valor (R$)"}</label>
            <input className="field-input" inputMode="decimal" value={f.amount} onChange={set("amount")} required />
            {form === "FECHAR" && <p className="mt-1 text-xs text-carvao-500">Esperado: {formatBRL(caixa.saldo.esperadoCents)}. Conte o dinheiro de verdade — não digite o esperado.</p>}
          </div>

          {form !== "FECHAR" && (
            <>
              <div>
                <label className="field-label">{form === "SAIDA" ? "Quem recebeu o dinheiro" : "Origem do dinheiro"}</label>
                <input className="field-input" value={f.party} onChange={set("party")} required />
              </div>
              {f.category === "DINHEIRO_MOTOBOY" && (
                <div>
                  <label className="field-label">Motoboy</label>
                  <select className="field-input" value={f.motoboyId} onChange={set("motoboyId")} required>
                    <option value="">Escolher…</option>
                    {caixa.motoboys.map((m) => <option key={m.id} value={m.id}>{m.nickname || m.fullName}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="field-label">{excecao ? "Motivo da exceção (escreva com detalhes)" : "Motivo detalhado"}</label>
                <textarea className="field-input" rows={2} value={f.reason} onChange={set("reason")} required placeholder={form === "SAIDA" && !excecao ? "Ex: troco de R$ 50 pro pedido 1234 (motoboy Zé)" : ""} />
              </div>
              <div>
                <label className="field-label">Pedido relacionado (opcional)</label>
                <input className="field-input" value={f.orderRef} onChange={set("orderRef")} />
              </div>
            </>
          )}

          {form === "FECHAR" && divFechar !== 0 && (
            <div>
              <p className="mb-1 text-sm font-semibold text-vinho-500">{mensagemDivergencia(divFechar, formatBRL)}</p>
              <textarea className="field-input" rows={2} value={f.divergenceReason} onChange={set("divergenceReason")} placeholder="Motivo da diferença" />
              <p className="mt-1 text-xs text-carvao-500">A justificativa não apaga a divergência: o valor continua registrado.</p>
            </div>
          )}

          <PhotoCapture
            key={formKey}
            kind={form === "FECHAR" ? "CAIXA_FECHAMENTO" : "CAIXA_MOVIMENTO"}
            label={form === "FECHAR" ? "Foto do dinheiro contado (obrigatória)" : "Foto ou comprovante (obrigatório)"}
            onChange={setFotoId}
          />

          {erro && <p className="text-sm text-vinho-500">{erro}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !pronto} className="btn-primary flex-1">{busy ? "Salvando…" : "Confirmar"}</button>
            <button type="button" onClick={() => setForm(null)} className="btn-secondary flex-1">Cancelar</button>
          </div>
        </form>
      )}

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Lançamentos de hoje</p>
        {caixa.movimentos.length === 0 && <p className="text-sm text-carvao-500">Nenhum lançamento ainda.</p>}
        {caixa.movimentos.map((m) => (
          <div key={m.id} className={`card ${m.status === "ESTORNADO" ? "opacity-60" : ""}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-carvao-900">
                  {ROTULO_CATEGORIA[m.category] ?? m.category}
                  {ehSaidaExcepcional(m) && <span className="ml-2 rounded-full bg-vinho-500/10 px-2 py-0.5 text-[10px] font-semibold text-vinho-500">Saída excepcional</span>}
                </p>
                <p className="text-xs text-carvao-500">
                  {m.kind === "SAIDA" ? "Recebeu" : "Origem"}: {m.party}
                  {m.motoboyId && ` · ${nomeMotoboy(m.motoboyId)?.nickname || nomeMotoboy(m.motoboyId)?.fullName}`}
                </p>
                <p className="text-xs text-carvao-500">{m.reason}</p>
                {m.status === "ESTORNADO" && <p className="text-xs font-semibold text-vinho-500">Estornado: {m.reversalReason}</p>}
                {m.originalAmountCents != null && <p className="text-xs text-carvao-500">Valor corrigido pela Administração (era {formatBRL(m.originalAmountCents)}): {m.amountChangeReason}</p>}
              </div>
              <p className={`shrink-0 font-display text-lg font-semibold ${m.kind === "ENTRADA" ? "text-oliva-500" : "text-vinho-500"} ${m.status === "ESTORNADO" ? "line-through" : ""}`}>
                {m.kind === "ENTRADA" ? "+" : "−"} {formatBRL(m.amountCents)}
              </p>
            </div>
            <div className="mt-1 flex gap-3 text-xs font-semibold">
              <a href={`/api/delivery/evidence/${m.evidenceId}`} target="_blank" rel="noreferrer" className="text-carvao-700 hover:underline">Ver comprovante</a>
              {m.status === "ATIVO" && nivel === "ADMIN" && m.category !== "PAGAMENTO_MOTOBOY" && m.category !== "ADIANTAMENTO" && <button onClick={() => corrigirValor(`/api/delivery/caixa/movimentos/${m.id}/valor`, `${m.kind === "SAIDA" ? "Saída" : "Entrada"}: ${ROTULO_CATEGORIA[m.category] ?? m.category} — ${m.party}.`, m.amountCents)} className="text-carvao-700 hover:underline">Corrigir valor</button>}
              {m.status === "ATIVO" && !fechado && (nivel === "ADMIN"
                ? <button onClick={() => estornar(m)} className="text-vinho-500 hover:underline">Estornar</button>
                : <button onClick={() => pedirCorrecao("ESTORNAR_MOVIMENTO", m.id, `Pedir à Administração para estornar ${m.kind === "SAIDA" ? "a saída" : "a entrada"} de ${formatBRL(m.amountCents)}.`)} className="text-vinho-500 hover:underline">Pedir correção</button>)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
