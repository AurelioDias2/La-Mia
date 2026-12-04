"use client";

import { useCallback, useEffect, useState } from "react";
import { api, dataBR, horaBR, qtd, ROTULO_MOV } from "@/components/estoque/util";
import { Selo, Titulo, Vazio } from "@/components/estoque/ui";
import { useNivel } from "@/components/estoque/NivelContext";
import { pedirTexto, avisar, confirmarAcao } from "@/lib/dialogo";

type Corr = { id: string; status: string; motivo: string; quantidadeCerta: string | null; pedidoPor: string; criadoEm: string; resolvidoPor: string | null; resolucao: string | null; lancamento: { item: string; unidade: string; tipo: string; quantidade: string; local: string; lote: string | null; dia: string } | null };
const COR: Record<string, string> = { PENDENTE: "bg-amber-100 text-amber-800", APROVADA: "bg-green-100 text-green-800", RECUSADA: "bg-red-100 text-red-800" };

/** Pedidos de correção: quem lançou errado pede; a Administração aprova (estorna e lança o certo) ou recusa. Nada é apagado. */
export default function Correcoes() {
  const { gestor } = useNivel();
  const [lista, setLista] = useState<Corr[] | null>(null);
  const [status, setStatus] = useState(gestor ? "PENDENTE" : "");
  const carregar = useCallback(async () => { const r = await api<{ correcoes: Corr[] }>(`correcoes${status ? `?status=${status}` : ""}`); if (r.ok) setLista(r.data.correcoes); }, [status]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function resolver(c: Corr, aprovar: boolean) {
    let nota: string | null = null;
    if (!aprovar) { nota = await pedirTexto("Por que está recusando a correção?", { titulo: "Recusar correção", botao: "Recusar", perigo: true }); if (!nota) return; }
    else if (!(await confirmarAcao("Aprovar? O lançamento errado é estornado (fica no histórico) e o certo é lançado.", { botao: "Aprovar" }))) return;
    const r = await api(`correcoes/${c.id}`, { corpo: { aprovar, nota } });
    if (!r.ok) void avisar(r.message ?? "", "Não foi possível"); else void carregar();
  }
  return (
    <div className="space-y-4">
      <Titulo>Correções</Titulo>
      {!gestor && <p className="text-sm text-[#71717A]">Aqui você acompanha os pedidos de correção que fez. Para pedir uma, abra <b>Minhas movimentações</b>.</p>}
      <select className="field-input w-auto py-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação"><option value="">Todas</option><option value="PENDENTE">Aguardando</option><option value="APROVADA">Aprovadas</option><option value="RECUSADA">Recusadas</option></select>
      {!lista ? <p className="text-sm text-[#71717A]">Carregando…</p> : lista.length === 0 ? <Vazio>Nenhum pedido de correção.</Vazio> : (
        <ul className="space-y-2">
          {lista.map((c) => (
            <li key={c.id} className="card space-y-2 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <p className="font-semibold">{c.lancamento?.item ?? "—"} <span className="font-normal text-[#71717A]">· {c.lancamento ? ROTULO_MOV[c.lancamento.tipo] : ""} de {c.lancamento ? qtd(Math.abs(Number(c.lancamento.quantidade)), c.lancamento.unidade) : ""} em {c.lancamento ? dataBR(c.lancamento.dia) : ""}</span></p>
                  <p>Quantidade certa: <b>{c.quantidadeCerta !== null ? (Number(c.quantidadeCerta) === 0 ? "anular o lançamento" : qtd(c.quantidadeCerta, c.lancamento?.unidade)) : "—"}</b></p>
                  <p className="text-[#71717A]">Motivo: {c.motivo} · pedido por {c.pedidoPor} em {horaBR(c.criadoEm)}</p>
                  {c.resolvidoPor && <p className="text-[#71717A]">{c.status === "APROVADA" ? "Aprovada" : "Recusada"} por {c.resolvidoPor}{c.resolucao ? `: ${c.resolucao}` : ""}</p>}
                </div>
                <Selo cor={COR[c.status] ?? ""}>{c.status === "PENDENTE" ? "Aguardando" : c.status === "APROVADA" ? "Aprovada" : "Recusada"}</Selo>
              </div>
              {gestor && c.status === "PENDENTE" && <div className="flex gap-2"><button className="btn-primary px-3 py-1.5 text-xs" onClick={() => void resolver(c, true)}>Aprovar</button><button className="btn-secondary px-3 py-1.5 text-xs" onClick={() => void resolver(c, false)}>Recusar</button></div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
