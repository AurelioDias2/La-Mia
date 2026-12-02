"use client";

import { pedirTexto, avisar } from "@/lib/dialogo";
import { useEffect, useState } from "react";
import { PhotoCapture } from "@/components/PhotoCapture";
import { formatBRL, parseBRL } from "@/lib/money";
import { ExportarBotoes } from "@/components/ExportarBotoes";

type Linha = {
  motoboyId: string; nome: string; ganhoCents: number; pagoCents: number; adiantadoCents: number; saldoCents: number;
  situacao: "PAGO" | "PARCIAL" | "PENDENTE"; diasSemFechamento: string[];
  pix: { tipo: string | null; chave: string; titular: string | null; emConferencia: boolean } | null;
};
type Pagamento = { id: string; motoboyId: string; nome: string; kind: "PAGAMENTO" | "ADIANTAMENTO"; method: "PIX" | "DINHEIRO"; amountCents: number; note: string | null; evidenceId: string; status: "ATIVO" | "ESTORNADO"; reversalReason: string | null; createdAt: string };
type Dados = { ciclo: string; de: string; ate: string; motoboys: Linha[]; pagamentos: Pagamento[] };

const CICLOS: Record<string, string> = { SEG_QUI: "Segunda a quinta", SEX_DOM: "Sexta a domingo", SEMANA: "Semana inteira", PERSONALIZADO: "Período personalizado" };
const br = (iso: string) => iso.split("-").reverse().join("/");
const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",");

export default function PagamentosPage() {
  const [ciclo, setCiclo] = useState("SEMANA");
  const [ref, setRef] = useState(hoje());
  const [de, setDe] = useState(hoje());
  const [ate, setAte] = useState(hoje());
  const [dados, setDados] = useState<Dados | null | undefined>(undefined);
  const [msg, setMsg] = useState<string | null>(null);
  const [nivel, setNivel] = useState<string | null>(null);
  const [form, setForm] = useState<{ motoboyId: string; kind: "PAGAMENTO" | "ADIANTAMENTO" } | null>(null);
  const [f, setF] = useState({ amount: "", method: "PIX", note: "" });
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [erro, setErro] = useState<{ texto: string; codigo?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const q = new URLSearchParams({ ciclo, ref });
    if (ciclo === "PERSONALIZADO") { q.set("de", de); q.set("ate", ate); }
    const res = await fetch(`/api/delivery/pagamentos?${q}`);
    if (res.status === 403) return setDados(null);
    const d = await res.json();
    if (!res.ok) { setMsg(d.message ?? "Não foi possível carregar."); return; }
    setMsg(null);
    setDados(d);
  }
  useEffect(() => { load(); fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level)); /* eslint-disable-next-line */ }, [ciclo, ref, de, ate]);

  function abrir(l: Linha, kind: "PAGAMENTO" | "ADIANTAMENTO") {
    setForm({ motoboyId: l.motoboyId, kind });
    setF({ amount: kind === "PAGAMENTO" && l.saldoCents > 0 ? reais(l.saldoCents) : "", method: l.pix && !l.pix.emConferencia ? "PIX" : "DINHEIRO", note: "" });
    setFotoId(null); setFormKey((k) => k + 1); setErro(null);
  }

  async function enviar(confirmarDuplicado = false) {
    if (!form || busy) return;
    setBusy(true); setErro(null);
    const res = await fetch("/api/delivery/pagamentos", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        motoboyId: form.motoboyId, kind: form.kind, cycle: ciclo, ref, de: ciclo === "PERSONALIZADO" ? de : null, ate: ciclo === "PERSONALIZADO" ? ate : null,
        amount: f.amount, method: f.method, evidenceId: fotoId, note: f.note, confirmarDuplicado,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => null);
      return setErro({ texto: d?.message ?? "Não foi possível salvar.", codigo: d?.error });
    }
    setForm(null);
    load();
  }

  async function estornar(p: Pagamento) {
    const motivo = await pedirTexto(`Estornar ${p.kind === "PAGAMENTO" ? "o pagamento" : "o adiantamento"} de ${formatBRL(p.amountCents)} a ${p.nome}? Fica guardado${p.method === "DINHEIRO" ? " e a saída do caixa também é estornada" : ""}. Motivo:`);
    if (!motivo) return;
    const res = await fetch(`/api/delivery/pagamentos/${p.id}/estornar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: motivo }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível estornar.");
    load();
  }

  if (dados === undefined) return <p className="text-carvao-500">Carregando…</p>;
  if (dados === null) return <div className="card"><p className="text-sm text-carvao-700">Os pagamentos são da Administração e do responsável pelo setor.</p></div>;

  const valor = parseBRL(f.amount);
  const pronto = valor !== null && valor > 0 && !!fotoId && (form?.kind !== "ADIANTAMENTO" || f.note.trim().length >= 5);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-semibold text-vinho-500">Pagamentos dos motoboys</h1>
        <p className="text-sm text-carvao-500">Todo pagamento precisa de comprovante. Em dinheiro, a saída do caixa é lançada sozinha.</p>
      </div>

      <div className="card space-y-2">
        <div>
          <label className="field-label">Ciclo</label>
          <select className="field-input" value={ciclo} onChange={(e) => setCiclo(e.target.value)}>
            {Object.entries(CICLOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        {ciclo !== "PERSONALIZADO" ? (
          <div><label className="field-label">Semana que contém o dia</label><input type="date" className="field-input" value={ref} onChange={(e) => e.target.value && setRef(e.target.value)} /></div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <div><label className="field-label">De</label><input type="date" className="field-input" value={de} onChange={(e) => e.target.value && setDe(e.target.value)} /></div>
            <div><label className="field-label">Até</label><input type="date" className="field-input" value={ate} onChange={(e) => e.target.value && setAte(e.target.value)} /></div>
          </div>
        )}
        {msg ? <p className="text-sm text-vinho-500">{msg}</p> : <p className="text-sm font-semibold text-carvao-900">Período: {br(dados.de)} a {br(dados.ate)}</p>}
      </div>

      <ExportarBotoes params={{ relatorio: "pagamentos", ciclo, ref, ...(ciclo === "PERSONALIZADO" ? { de, ate } : {}) }} rotulo="Enviar / baixar o resumo desse período" />

      {dados.motoboys.map((m) => (
        <div key={m.motoboyId} className="card space-y-2">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-carvao-900">{m.nome}</p>
            <span className="rounded-full bg-crosta-100 px-2 py-0.5 text-[11px] font-semibold text-carvao-700">
              {m.ganhoCents === 0 && m.pagoCents + m.adiantadoCents === 0 ? "Sem entregas" : m.situacao === "PAGO" ? "Pago" : m.situacao === "PARCIAL" ? "Parcial" : "A pagar"}
            </span>
          </div>
          <div className="space-y-0.5 text-sm">
            <p className="flex justify-between"><span>Ganho no período</span><span className="font-semibold">{formatBRL(m.ganhoCents)}</span></p>
            <p className="flex justify-between"><span>Já pago</span><span>{formatBRL(m.pagoCents)}</span></p>
            <p className="flex justify-between"><span>Adiantado</span><span>{formatBRL(m.adiantadoCents)}</span></p>
            <p className="flex justify-between border-t border-carvao-100 pt-1"><span>Saldo</span><span className={`font-semibold ${m.saldoCents < 0 ? "text-vinho-500" : ""}`}>{formatBRL(m.saldoCents)}</span></p>
          </div>
          <a href={`/delivery/relatorio?motoboyId=${m.motoboyId}&de=${dados.de}&ate=${dados.ate}`} className="text-xs font-semibold text-vinho-500 hover:underline">Ver entregas e divergências desse período</a>
          {m.diasSemFechamento.length > 0 && (
            <p className="text-xs text-vinho-500">Dias sem fechamento do motoboy: {m.diasSemFechamento.map(br).join(", ")}. O relatório do site desses dias ainda não entrou na conta.</p>
          )}
          {m.pix && <p className="text-xs text-carvao-500">Pix: {m.pix.chave}{m.pix.titular ? ` · ${m.pix.titular}` : ""}{m.pix.emConferencia ? " (chave em conferência — não pagar ainda)" : ""}</p>}
          {!m.pix && <p className="text-xs text-carvao-500">Sem chave Pix cadastrada.</p>}

          {form?.motoboyId !== m.motoboyId && (
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => abrir(m, "PAGAMENTO")} disabled={m.saldoCents <= 0} className="btn-primary text-sm disabled:opacity-50">Pagar</button>
              <button onClick={() => abrir(m, "ADIANTAMENTO")} className="btn-secondary text-sm">Adiantamento</button>
            </div>
          )}

          {form?.motoboyId === m.motoboyId && (
            <form onSubmit={(e) => { e.preventDefault(); enviar(); }} className="space-y-3 border-t border-carvao-100 pt-3">
              <p className="text-sm font-semibold text-carvao-900">{form.kind === "PAGAMENTO" ? "Pagamento" : "Adiantamento"} — {m.nome}</p>
              <div className="grid grid-cols-2 gap-2">
                <div><label className="field-label">Valor (R$)</label><input className="field-input" inputMode="decimal" value={f.amount} onChange={(e) => setF((x) => ({ ...x, amount: e.target.value }))} required /></div>
                <div>
                  <label className="field-label">Forma</label>
                  <select className="field-input" value={f.method} onChange={(e) => setF((x) => ({ ...x, method: e.target.value }))}>
                    <option value="PIX">Pix</option>
                    <option value="DINHEIRO">Dinheiro (sai do caixa)</option>
                  </select>
                </div>
              </div>
              {form.kind === "PAGAMENTO" && <p className="text-xs text-carvao-500">Pagamento parcial é permitido; o saldo é {formatBRL(m.saldoCents)}.</p>}
              <div>
                <label className="field-label">{form.kind === "ADIANTAMENTO" ? "Justificativa (obrigatória)" : "Observação (opcional)"}</label>
                <textarea className="field-input" rows={2} value={f.note} onChange={(e) => setF((x) => ({ ...x, note: e.target.value }))} />
              </div>
              <PhotoCapture key={formKey} kind="PAGAMENTO_MOTOBOY" label={f.method === "PIX" ? "Comprovante do Pix (obrigatório)" : "Foto do dinheiro entregue / recibo (obrigatória)"} onChange={setFotoId} />
              {erro && (
                <div className="space-y-2">
                  <p className="text-sm text-vinho-500">{erro.texto}</p>
                  {erro.codigo === "POSSIVEL_DUPLICIDADE" && <button type="button" onClick={() => enviar(true)} className="btn-secondary w-full text-sm">É outro pagamento — confirmar mesmo assim</button>}
                </div>
              )}
              <div className="flex gap-2">
                <button type="submit" disabled={busy || !pronto} className="btn-primary flex-1">{busy ? "Salvando…" : "Confirmar"}</button>
                <button type="button" onClick={() => setForm(null)} className="btn-secondary flex-1">Cancelar</button>
              </div>
            </form>
          )}
        </div>
      ))}
      {dados.motoboys.length === 0 && <p className="text-sm text-carvao-500">Nenhum motoboy cadastrado.</p>}

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Pagamentos desse período</p>
        {dados.pagamentos.length === 0 && <p className="text-sm text-carvao-500">Nenhum pagamento ainda.</p>}
        {dados.pagamentos.map((p) => (
          <div key={p.id} className={`card ${p.status === "ESTORNADO" ? "opacity-60" : ""}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-carvao-900">{p.nome} · {p.kind === "PAGAMENTO" ? "Pagamento" : "Adiantamento"} · {p.method === "PIX" ? "Pix" : "Dinheiro"}</p>
                <p className="text-xs text-carvao-500">{new Date(p.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>
                {p.note && <p className="text-xs text-carvao-500">{p.note}</p>}
                {p.status === "ESTORNADO" && <p className="text-xs font-semibold text-vinho-500">Estornado: {p.reversalReason}</p>}
              </div>
              <p className={`shrink-0 font-display text-lg font-semibold text-vinho-500 ${p.status === "ESTORNADO" ? "line-through" : ""}`}>{formatBRL(p.amountCents)}</p>
            </div>
            <div className="mt-1 flex gap-3 text-xs font-semibold">
              <a href={`/api/delivery/evidence/${p.evidenceId}`} target="_blank" rel="noreferrer" className="text-carvao-700 hover:underline">Ver comprovante</a>
              {nivel === "ADMIN" && p.status === "ATIVO" && <button onClick={() => estornar(p)} className="text-vinho-500 hover:underline">Estornar</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
