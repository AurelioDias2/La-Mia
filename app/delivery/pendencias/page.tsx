"use client";

import { useEffect, useState } from "react";
import { pedirTexto, confirmarAcao, avisar } from "@/lib/dialogo";
import { PhotoCapture } from "@/components/PhotoCapture";
import { formatBRL, parseBRL } from "@/lib/money";

type Tipo = "DINHEIRO" | "MAQUININHA" | "COMANDA" | "PRESTAR_CONTA";
type Item = { id: string; tipo: Tipo; dia: string; diasEmAberto: number; descricao: string; valorCents: number | null; recebidoCents: number; faltaCents: number | null; pedido: string | null; automatica: boolean };
type Grupo = { motoboyId: string; nome: string; devidoCents: number; itens: Item[]; mensagem: string };
type Dados = {
  total: number; devidoCents: number; porMotoboy: Grupo[];
  historico: { id: string; motoboy: string; tipo: Tipo; dia: string; descricao: string; situacao: "RESOLVIDA" | "BAIXADA"; nota: string | null; quando: string | null }[];
};
type Motoboy = { id: string; fullName: string; nickname: string | null; active: boolean };

const ROTULO: Record<Tipo, string> = { DINHEIRO: "Dinheiro", MAQUININHA: "Maquininha / extrato", COMANDA: "Comanda faltando", PRESTAR_CONTA: "Prestar conta" };
const br = (iso: string) => iso.split("-").reverse().join("/");
const idade = (d: number) => (d === 0 ? "de hoje" : d === 1 ? "de ontem" : `há ${d} dias`);

export default function PendenciasPage() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [motoboys, setMotoboys] = useState<Motoboy[]>([]);
  const [admin, setAdmin] = useState(false);
  const [form, setForm] = useState(false);
  const [f, setF] = useState({ motoboyId: "", kind: "" as "" | Tipo, amount: "", orderRef: "", note: "" });
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // recebimento de dinheiro em andamento
  const [recebendo, setRecebendo] = useState<string | null>(null);
  const [valor, setValor] = useState("");
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [fotoKey, setFotoKey] = useState(0);

  async function load() {
    const res = await fetch("/api/delivery/pendencias");
    if (res.ok) setDados(await res.json());
  }
  useEffect(() => {
    load();
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setAdmin(d.level === "ADMIN"));
    fetch("/api/delivery/motoboys").then((r) => r.json()).then((m: Motoboy[]) => setMotoboys(Array.isArray(m) ? m.filter((x) => x.active) : []));
  }, []);

  async function criar(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErro(null);
    const res = await fetch("/api/delivery/pendencias", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    setBusy(false);
    if (!res.ok) return setErro((await res.json().catch(() => null))?.message ?? "Não foi possível salvar.");
    setForm(false); setF({ motoboyId: "", kind: "", amount: "", orderRef: "", note: "" });
    load();
  }

  async function receber(i: Item) {
    const cents = parseBRL(valor);
    if (cents === null || cents <= 0) return void avisar("Digite quanto o motoboy entregou.");
    if (!fotoId) return void avisar("Tire a foto do dinheiro.");
    setBusy(true);
    const res = await fetch(`/api/delivery/pendencias/${i.id}/receber`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount: valor, evidenceId: fotoId }) });
    setBusy(false);
    if (!res.ok) return void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível lançar.");
    setRecebendo(null); setValor(""); setFotoId(null); setFotoKey((k) => k + 1);
    load();
  }

  async function resolver(i: Item) {
    const txt = i.tipo === "COMANDA" ? "A comanda foi entregue?" : i.tipo === "MAQUININHA" ? "A maquininha voltou e o extrato foi mostrado?" : "O motoboy prestou conta?";
    if (!(await confirmarAcao(txt, { botao: "Sim, resolvido" }))) return;
    const res = await fetch(`/api/delivery/pendencias/${i.id}/resolver`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível concluir.");
    load();
  }

  async function baixa(i: Item) {
    const reason = await pedirTexto("Por que está dando baixa? (ex.: descontado do pagamento, perdoado pela Direção)", { botao: "Dar baixa" });
    if (!reason?.trim()) return;
    const res = await fetch(`/api/delivery/pendencias/${i.id}/baixa`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) });
    if (!res.ok) void avisar((await res.json().catch(() => null))?.message ?? "Não foi possível dar baixa.");
    load();
  }

  async function copiar(g: Grupo) {
    try { await navigator.clipboard.writeText(g.mensagem); void avisar("Mensagem de cobrança copiada. É só colar no WhatsApp do motoboy."); }
    catch { void pedirTexto("Copie a mensagem:", { valorInicial: g.mensagem, opcional: true }); }
  }

  if (!dados) return <p className="text-carvao-500">Carregando…</p>;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-vinho-500">Cobrar motoboys</h1>
        <p className="text-xs text-carvao-500">Tudo que ficou em aberto: dinheiro que o motoboy levou na última rota, maquininha sem prestar conta, comanda faltando. Fica aqui até ser resolvido.</p>
      </div>

      {!form ? (
        <button onClick={() => setForm(true)} className="btn-primary w-full">+ Deixar em aberto pro motoboy</button>
      ) : (
        <form onSubmit={criar} className="card space-y-3">
          <p className="text-sm font-semibold text-carvao-700">O que ficou em aberto?</p>
          <div>
            <label className="field-label">Motoboy</label>
            <select className="field-input" value={f.motoboyId} onChange={(e) => setF({ ...f, motoboyId: e.target.value })} required>
              <option value="">Escolher…</option>
              {motoboys.map((m) => <option key={m.id} value={m.id}>{m.nickname || m.fullName}</option>)}
            </select>
          </div>
          <div>
            <label className="field-label">Tipo</label>
            <select className="field-input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Tipo })} required>
              <option value="">Escolher…</option>
              <option value="DINHEIRO">Saiu com dinheiro e não entregou</option>
              <option value="MAQUININHA">Saiu com a maquininha e não prestou conta</option>
              <option value="COMANDA">Falta entregar uma comanda</option>
              <option value="PRESTAR_CONTA">Não prestou conta do dia</option>
            </select>
          </div>
          {f.kind === "DINHEIRO" && (
            <div>
              <label className="field-label">Quanto ficou com ele (R$)</label>
              <input className="field-input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="Ex.: 70,00" required />
            </div>
          )}
          {f.kind === "COMANDA" && (
            <div>
              <label className="field-label">Número do pedido</label>
              <input className="field-input" value={f.orderRef} onChange={(e) => setF({ ...f, orderRef: e.target.value })} placeholder="Ex.: #4512" />
            </div>
          )}
          <div>
            <label className="field-label">Observação (opcional)</label>
            <input className="field-input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Ex.: saiu na última rota às 22h" />
          </div>
          {erro && <p className="text-sm text-vinho-500">{erro}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="btn-primary flex-1">{busy ? "Salvando…" : "Deixar em aberto"}</button>
            <button type="button" onClick={() => setForm(false)} className="btn-secondary flex-1">Cancelar</button>
          </div>
        </form>
      )}

      {dados.total === 0 ? (
        <div className="card text-sm text-oliva-500">Nada em aberto com os motoboys. ✓</div>
      ) : (
        <>
          <div className="card flex justify-between text-sm">
            <span>{dados.total} pendência{dados.total === 1 ? "" : "s"} em aberto</span>
            {dados.devidoCents > 0 && <span className="font-semibold text-vinho-500">{formatBRL(dados.devidoCents)} em dinheiro</span>}
          </div>
          {dados.porMotoboy.map((g) => (
            <div key={g.motoboyId} className="card space-y-3">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-carvao-700">{g.nome}</p>
                <button onClick={() => copiar(g)} className="text-xs font-semibold text-vinho-500 hover:underline">Copiar mensagem de cobrança</button>
              </div>
              {g.itens.map((i) => (
                <div key={i.id} className="space-y-1 rounded-xl border border-carvao-100 p-3 text-sm">
                  <p className="flex justify-between">
                    <span className="font-semibold">{ROTULO[i.tipo]}</span>
                    {i.faltaCents != null && <span className="font-semibold text-vinho-500">{formatBRL(i.faltaCents)}</span>}
                  </p>
                  <p className="text-xs text-carvao-700">{i.descricao}</p>
                  <p className={`text-xs ${i.diasEmAberto >= 1 ? "font-semibold text-vinho-500" : "text-carvao-500"}`}>{br(i.dia)} · {idade(i.diasEmAberto)}{i.automatica && " · o sistema deixou em aberto ao encerrar o dia"}</p>
                  {i.valorCents != null && i.recebidoCents > 0 && <p className="text-xs text-oliva-500">Já devolveu {formatBRL(i.recebidoCents)} de {formatBRL(i.valorCents)}</p>}

                  {recebendo === i.id ? (
                    <div className="space-y-2 pt-2">
                      <label className="field-label">Quanto o motoboy entregou agora (R$)</label>
                      <input className="field-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder={i.faltaCents != null ? (i.faltaCents / 100).toFixed(2).replace(".", ",") : ""} />
                      <PhotoCapture key={fotoKey} kind="CAIXA_MOVIMENTO" label="Foto do dinheiro (obrigatória)" onChange={setFotoId} />
                      <p className="text-[11px] text-carvao-500">O dinheiro entra no caixa de hoje. Pode entregar em partes.</p>
                      <div className="flex gap-2">
                        <button disabled={busy} onClick={() => receber(i)} className="btn-primary flex-1">{busy ? "Salvando…" : "Lançar no caixa"}</button>
                        <button onClick={() => { setRecebendo(null); setValor(""); setFotoId(null); }} className="btn-secondary flex-1">Cancelar</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2 pt-2">
                      {i.tipo === "DINHEIRO" ? (
                        <button onClick={() => { setRecebendo(i.id); setValor(""); setFotoId(null); }} className="btn-primary px-3 py-1 text-xs">Receber dinheiro</button>
                      ) : (
                        <button onClick={() => resolver(i)} className="btn-primary px-3 py-1 text-xs">{i.tipo === "COMANDA" ? "Comanda entregue" : i.tipo === "MAQUININHA" ? "Maquininha devolvida" : "Prestou conta"}</button>
                      )}
                      {admin && <button onClick={() => baixa(i)} className="btn-secondary px-3 py-1 text-xs">Dar baixa (Administração)</button>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </>
      )}

      {dados.historico.length > 0 && (
        <div className="card space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-carvao-500">Últimas resolvidas</p>
          {dados.historico.map((h) => (
            <p key={h.id} className="text-xs text-carvao-700">
              {h.motoboy} · {ROTULO[h.tipo]} ({br(h.dia)}) — {h.situacao === "BAIXADA" ? "baixa" : "resolvida"}{h.nota ? `: ${h.nota}` : ""}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
