"use client";

import { useCallback, useEffect, useState } from "react";
import { BuscaItem, type ItemBusca } from "@/components/estoque/BuscaItem";
import { api, dataBR, novaChave, qtd, reais, UNIDADES } from "@/components/estoque/util";
import { Erro, Selo, Titulo, Vazio, lerArquivoBase64 } from "@/components/estoque/ui";
import { useNivel } from "@/components/estoque/NivelContext";
import { pedirTexto, avisar } from "@/lib/dialogo";
import { BotaoExcluir } from "@/components/estoque/Solicitar";

type Perda = { id: string; item: string; unidade: string; quantity: string; motivo: string; motivoRotulo: string; observacao: string | null; valorCents: number | null; status: string; temFoto: boolean; local: string; usuario: string; dia: string; resolucao: string | null };
type Lote = { id: string; code: string; saldo: string; validadeEfetiva: string | null; vencido: boolean };
const COR: Record<string, [string, string]> = { PENDENTE: ["Aguardando aprovação", "bg-amber-100 text-amber-800"], EFETIVADA: ["Baixada", "bg-green-100 text-green-800"], RECUSADA: ["Recusada", "bg-red-100 text-red-800"] };

export default function Perdas() {
  const { gestor } = useNivel();
  const [lista, setLista] = useState<Perda[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [motivos, setMotivos] = useState<{ id: string; nome: string }[]>([]);
  const [status, setStatus] = useState("");
  const [item, setItem] = useState<ItemBusca | null>(null);
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [f, setF] = useState({ quantity: "", reason: "", note: "", lotId: "" });
  const [foto, setFoto] = useState<File | null>(null);
  const [chave, setChave] = useState(novaChave());
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const carregar = useCallback(async () => {
    const r = await api<{ perdas: Perda[]; totalCents: number | null; motivos: { id: string; nome: string }[] }>(`perdas${status ? `?status=${status}` : ""}`);
    if (r.ok) { setLista(r.data.perdas); setTotal(r.data.totalCents); setMotivos(r.data.motivos); }
  }, [status]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => {
    setLotes([]); setF((x) => ({ ...x, lotId: "" }));
    if (item) void api<{ lotes: Lote[] }>(`itens/${item.id}`).then((r) => r.ok && setLotes(r.data.lotes));
  }, [item]);

  async function registrar() {
    if (!item) return setErro("Escolha o item.");
    setEnviando(true); setErro(null); setOk(null);
    const ft = foto ? await lerArquivoBase64(foto) : null;
    const r = await api<{ status: string; valorCents: number | null; limiteCents: number }>("perdas", { corpo: { chave, itemId: item.id, quantity: f.quantity, reason: f.reason, note: f.note || null, lotId: f.lotId || null, photoBase64: ft?.base64 ?? null, photoMime: ft?.mime ?? null } });
    setEnviando(false);
    if (!r.ok) return setErro(r.message);
    setOk(r.data.status === "PENDENTE" ? `Perda de ${reais(r.data.valorCents)} registrada. Como passa de ${reais(r.data.limiteCents)}, o saldo só baixa quando o Gestor aprovar.` : "Perda registrada e baixada do estoque.");
    setItem(null); setF({ quantity: "", reason: "", note: "", lotId: "" }); setFoto(null); setChave(novaChave()); void carregar();
  }
  async function resolver(p: Perda, aprovar: boolean) {
    const nota = aprovar ? null : await pedirTexto("Por que está recusando essa perda?", { titulo: "Recusar perda", botao: "Recusar", perigo: true });
    if (!aprovar && !nota) return;
    const r = await api(`perdas/${p.id}`, { corpo: { aprovar, nota } });
    if (!r.ok) void avisar(r.message ?? ""); else void carregar();
  }

  return (
    <div className="space-y-4">
      <Titulo>Perdas</Titulo>
      <section className="card space-y-3">
        <h2 className="text-base font-semibold">Registrar perda</h2>
        <p className="text-xs text-[#71717A]">Perda de verdade (vencimento, queda, avaria…). Consumo normal do dia vai na <b>Baixa diária</b>.</p>
        {item ? <p className="flex items-center justify-between rounded-lg bg-[#F7EEEF] px-3 py-2 text-sm"><b>{item.name}</b><button className="text-xs font-semibold text-[#722F37] underline" onClick={() => setItem(null)}>trocar</button></p> : <BuscaItem placeholder="Qual item?" onEscolher={setItem} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="field-label">Quantidade{item ? ` (${UNIDADES[item.unit]})` : ""}</span><input className="field-input" inputMode="decimal" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></label>
          <label className="block"><span className="field-label">Motivo</span><select className="field-input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}><option value="">Escolha…</option>{motivos.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</select></label>
          {lotes.length > 0 && <label className="block"><span className="field-label">Lote (opcional)</span><select className="field-input" value={f.lotId} onChange={(e) => setF({ ...f, lotId: e.target.value })}><option value="">Automático (vence primeiro)</option>{lotes.map((l) => <option key={l.id} value={l.id}>{l.code} · {qtd(l.saldo)}{l.validadeEfetiva ? ` · vence ${dataBR(l.validadeEfetiva)}` : ""}{l.vencido ? " · VENCIDO" : ""}</option>)}</select></label>}
          <label className="block"><span className="field-label">Foto (recomendado)</span><input type="file" accept="image/*" capture="environment" className="field-input text-sm" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} /></label>
        </div>
        <label className="block"><span className="field-label">O que aconteceu</span><input className="field-input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="ex.: caiu da prateleira" /></label>
        <Erro>{erro}</Erro>{ok && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{ok}</p>}
        <button className="btn-primary w-full sm:w-auto" disabled={enviando || !item || !f.quantity || !f.reason} onClick={() => void registrar()}>Registrar perda</button>
      </section>

      <div className="flex items-center justify-between gap-2">
        <select className="field-input w-auto py-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação"><option value="">Todas</option><option value="PENDENTE">Aguardando aprovação</option><option value="EFETIVADA">Baixadas</option><option value="RECUSADA">Recusadas</option></select>
        {total !== null && <span className="text-sm text-[#71717A]">Total (sem recusadas): <b>{reais(total)}</b></span>}
      </div>
      {!lista ? <p className="text-sm text-[#71717A]">Carregando…</p> : lista.length === 0 ? <Vazio>Nenhuma perda registrada.</Vazio> : (
        <ul className="space-y-2">
          {lista.map((p) => (
            <li key={p.id} className="card flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{p.item} · {qtd(p.quantity, p.unidade)} <span className="font-normal text-[#71717A]">· {p.motivoRotulo}</span></span>
                <span className="block text-xs text-[#71717A]">{dataBR(p.dia)} · {p.usuario} · {p.local}{p.valorCents !== null ? ` · ${reais(p.valorCents)}` : ""}{p.observacao ? ` · ${p.observacao}` : ""}{p.resolucao ? ` · ${p.resolucao}` : ""}</span>
                {p.temFoto && <a className="text-xs font-semibold text-[#722F37] underline" target="_blank" rel="noreferrer" href={`/api/estoque/perdas/${p.id}/foto`}>ver foto</a>}
              </span>
              <span className="flex items-center gap-2">
                <Selo cor={COR[p.status]?.[1] ?? ""}>{COR[p.status]?.[0] ?? p.status}</Selo>
                {gestor && p.status === "PENDENTE" && <><button className="btn-primary px-3 py-1.5 text-xs" onClick={() => void resolver(p, true)}>Aprovar</button><button className="btn-secondary px-3 py-1.5 text-xs" onClick={() => void resolver(p, false)}>Recusar</button></>}
                {p.status !== "EFETIVADA" && <BotaoExcluir tipo="EXCLUIR_PERDA" id={p.id} nome={`perda de ${p.item}`} aoConcluir={() => void carregar()} />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
