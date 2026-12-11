"use client";

import { useCallback, useEffect, useState } from "react";
import { api, dataBR, horaBR, qtd, ROTULO_MOV } from "@/components/estoque/util";
import { Erro, Selo, Titulo, Vazio } from "@/components/estoque/ui";

type Mov = { id: string; quando: string; dia: string; item: string; unidade: string; tipo: string; quantidade: string; motivo: string | null; destino: string | null; local: string; lote: string | null; estornado: boolean; corrigivel: boolean; correcaoPendente: boolean };

/** O que a própria pessoa lançou nos últimos dias. Lançou errado? Pede a correção aqui (a Administração aprova; nada é apagado). */
export default function MinhasMovimentacoes() {
  const [lista, setLista] = useState<Mov[] | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [f, setF] = useState({ certa: "", motivo: "" });
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const carregar = useCallback(async () => { const r = await api<{ movimentos: Mov[] }>("minhas-movimentacoes"); if (r.ok) setLista(r.data.movimentos); }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  async function pedir(m: Mov) {
    setErro(null);
    const r = await api("correcoes", { corpo: { movementId: m.id, correctQty: f.certa, reason: f.motivo } });
    if (!r.ok) return setErro(r.message);
    setAberto(null); setF({ certa: "", motivo: "" }); setOk("Pedido enviado. A Administração vai conferir."); void carregar();
  }
  return (
    <div className="space-y-4">
      <Titulo>Minhas movimentações</Titulo>
      <p className="text-sm text-[#71717A]">Últimos 14 dias. Para corrigir um lançamento errado, toque em “Pedir correção”.</p>
      {ok && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{ok}</p>}
      {!lista ? <p className="text-sm text-[#71717A]">Carregando…</p> : lista.length === 0 ? <Vazio>Você ainda não lançou nada nos últimos dias.</Vazio> : (
        <ul className="space-y-2">
          {lista.map((m) => (
            <li key={m.id} className="card space-y-2 py-3">
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0"><span className="block truncate text-sm font-semibold">{m.item}</span><span className="block text-xs text-[#71717A]">{ROTULO_MOV[m.tipo] ?? m.tipo}{m.motivo ? ` · ${m.motivo}` : ""}{m.destino ? ` → ${m.destino}` : ""} · {dataBR(m.dia)} ({horaBR(m.quando)}) · {m.local}{m.lote ? ` · lote ${m.lote}` : ""}</span></span>
                <span className="text-right"><span className={`block font-bold ${Number(m.quantidade) < 0 ? "text-red-700" : "text-green-700"}`}>{Number(m.quantidade) > 0 ? "+" : ""}{qtd(m.quantidade, m.unidade)}</span>
                  {m.estornado && <Selo cor="bg-zinc-100 text-zinc-700">Estornado</Selo>}{m.correcaoPendente && <Selo cor="bg-amber-100 text-amber-800">Correção pedida</Selo>}</span>
              </div>
              {m.corrigivel && !m.correcaoPendente && aberto !== m.id && <button className="text-xs font-semibold text-[#722F37] underline" onClick={() => { setAberto(m.id); setErro(null); }}>Pedir correção</button>}
              {aberto === m.id && (
                <div className="space-y-2 rounded-lg bg-[#F8F9FB] p-3">
                  <label className="block"><span className="field-label">Quantidade certa ({m.unidade.toLowerCase()}) — 0 para anular</span><input className="field-input" inputMode="decimal" value={f.certa} onChange={(e) => setF({ ...f, certa: e.target.value })} /></label>
                  <label className="block"><span className="field-label">O que aconteceu</span><input className="field-input" value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })} placeholder="ex.: digitei 5 em vez de 2" /></label>
                  <Erro>{erro}</Erro>
                  <div className="flex gap-2"><button className="btn-primary px-3 py-2 text-sm" disabled={!f.certa || f.motivo.trim().length < 3} onClick={() => void pedir(m)}>Enviar pedido</button><button className="btn-secondary px-3 py-2 text-sm" onClick={() => setAberto(null)}>Cancelar</button></div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
