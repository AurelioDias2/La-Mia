"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/estoque/util";
import { Selo, Titulo, Vazio } from "@/components/estoque/ui";

type N = { key: string; tipo: string; grupo: string; severidade: "CRITICA" | "ALTA" | "MEDIA" | "INFO"; titulo: string; texto: string; href: string; lida: boolean };
const COR = { CRITICA: "bg-red-100 text-red-800", ALTA: "bg-orange-100 text-orange-800", MEDIA: "bg-amber-100 text-amber-800", INFO: "bg-sky-100 text-sky-800" };
const ROT = { CRITICA: "Crítica", ALTA: "Alta", MEDIA: "Média", INFO: "Informação" };

/** Avisos calculados na hora: estoque, validade, baixa pendente, notas, correções… Ler tira da lista de não lidas. */
export default function Notificacoes() {
  const [d, setD] = useState<{ notificacoes: N[]; naoLidas: number; porGrupo: Record<string, number> } | null>(null);
  const [grupo, setGrupo] = useState("");
  const [soNaoLidas, setSoNaoLidas] = useState(false);
  const carregar = useCallback(async () => { const r = await api<NonNullable<typeof d>>("notificacoes"); if (r.ok) setD(r.data); }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  const marcar = async (keys: string[]) => { if (keys.length) { await api("notificacoes", { corpo: { keys } }); void carregar(); } };

  if (!d) return <p className="text-sm text-[#71717A]">Carregando…</p>;
  const grupos = [...new Set(d.notificacoes.map((n) => n.grupo))];
  const lista = d.notificacoes.filter((n) => (!grupo || n.grupo === grupo) && (!soNaoLidas || !n.lida));
  return (
    <div className="space-y-4">
      <Titulo acao={d.naoLidas > 0 ? <button className="btn-secondary px-3 py-2 text-sm" onClick={() => void marcar(lista.filter((n) => !n.lida).map((n) => n.key))}>Marcar tudo como lido</button> : undefined}>Notificações</Titulo>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setGrupo("")} className={`rounded-full border px-3 py-1 text-xs font-semibold ${!grupo ? "border-[#722F37] bg-[#722F37] text-white" : "border-[#E4E4E7] bg-white"}`}>Todas</button>
        {grupos.map((g) => <button key={g} onClick={() => setGrupo(g)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${grupo === g ? "border-[#722F37] bg-[#722F37] text-white" : "border-[#E4E4E7] bg-white"}`}>{g}{d.porGrupo[g] ? ` (${d.porGrupo[g]})` : ""}</button>)}
        <label className="ml-auto flex items-center gap-1.5 text-xs"><input type="checkbox" checked={soNaoLidas} onChange={(e) => setSoNaoLidas(e.target.checked)} />só não lidas</label>
      </div>
      {lista.length === 0 ? <Vazio>Nenhum aviso. Tudo em dia.</Vazio> : (
        <ul className="space-y-2">
          {lista.map((n) => (
            <li key={n.key} className={`card flex items-start justify-between gap-3 py-3 ${n.lida ? "opacity-60" : ""}`}>
              <Link href={n.href} onClick={() => void marcar([n.key])} className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{n.titulo}</span>
                <span className="block text-xs text-[#71717A]">{n.texto}</span>
              </Link>
              <span className="flex flex-col items-end gap-1"><Selo cor={COR[n.severidade]}>{ROT[n.severidade]}</Selo><span className="text-[11px] text-[#71717A]">{n.grupo}</span>{!n.lida && <button className="text-[11px] font-semibold text-[#722F37] underline" onClick={() => void marcar([n.key])}>marcar lida</button>}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
