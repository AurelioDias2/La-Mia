"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, dataBR, horaBR, qtd, reais, ROTULO_MOV } from "@/components/estoque/util";
import { Erro, Selo, Titulo, Vazio } from "@/components/estoque/ui";

type L = { id: string; quando: string; dia: string; tipo: string; quantidade: string; saldoAnterior: string; saldoPosterior: string; motivo: string | null; observacao: string | null; origem: string | null; destino: string | null; local: string; lote: string | null; usuario: string; documento: { tipo: string; id: string | null } | null; estornado: boolean; ehEstorno: boolean; custoCents: number | null };

/** Extrato do item: cada movimento com saldo anterior e posterior, quem fez, motivo e documento de origem. */
export default function Extrato() {
  const { id } = useParams<{ id: string }>();
  const [nome, setNome] = useState("");
  const [unidade, setUnidade] = useState("UN");
  const [f, setF] = useState({ de: "", ate: "", tipo: "" });
  const [d, setD] = useState<{ linhas: L[]; saldoAtual: string } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => { void api<{ item: { name: string; unit: string } }>(`itens/${id}`).then((r) => { if (r.ok) { setNome(r.data.item.name); setUnidade(r.data.item.unit); } }); }, [id]);
  useEffect(() => {
    const q = new URLSearchParams({ itemId: id });
    for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
    setD(null);
    void api<NonNullable<typeof d>>(`extrato?${q}`).then((r) => (r.ok ? setD(r.data) : setErro(r.message)));
  }, [id, f]);
  return (
    <div className="space-y-4">
      <Link href={`/estoque/itens/${id}`} className="text-sm font-semibold text-[#722F37]">← {nome || "Item"}</Link>
      <Titulo>Extrato</Titulo>
      <section className="card grid gap-3 sm:grid-cols-3">
        <label className="block"><span className="field-label">De</span><input type="date" className="field-input" value={f.de} onChange={(e) => setF({ ...f, de: e.target.value })} /></label>
        <label className="block"><span className="field-label">Até</span><input type="date" className="field-input" value={f.ate} onChange={(e) => setF({ ...f, ate: e.target.value })} /></label>
        <label className="block"><span className="field-label">Tipo</span><select className="field-input" value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}><option value="">Todos</option>{Object.entries(ROTULO_MOV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      </section>
      <Erro>{erro}</Erro>
      {!d && !erro && <p className="text-sm text-[#71717A]">Carregando…</p>}
      {d && (d.linhas.length === 0 ? <Vazio>Nenhum movimento nesse filtro.</Vazio> : (
        <div className="overflow-x-auto rounded-xl border border-[#E4E4E7] bg-white">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-[#F8F9FB] text-xs text-[#71717A]"><tr><th className="px-3 py-2">Quando</th><th>Tipo / motivo</th><th className="text-right">Anterior</th><th className="text-right">Movimento</th><th className="text-right">Posterior</th><th className="px-3">Quem · onde</th></tr></thead>
            <tbody>
              {d.linhas.map((l) => (
                <tr key={l.id} className="border-t border-[#E4E4E7] align-top">
                  <td className="px-3 py-2 text-xs">{dataBR(l.dia)}<br /><span className="text-[#71717A]">{horaBR(l.quando)}</span></td>
                  <td className="py-2 text-xs"><b>{ROTULO_MOV[l.tipo] ?? l.tipo}</b>{l.motivo ? ` · ${l.motivo}` : ""}{l.destino ? ` → ${l.destino}` : ""}{l.estornado && <> <Selo cor="bg-zinc-100 text-zinc-700">estornado</Selo></>}{l.observacao && <span className="block text-[#71717A]">{l.observacao}</span>}{l.documento && <span className="block text-[#71717A]">{l.documento.tipo === "NOTA_FISCAL" && l.documento.id ? <Link className="underline" href={`/estoque/notas/${l.documento.id}`}>nota fiscal</Link> : l.documento.tipo.toLowerCase().replace(/_/g, " ")}</span>}</td>
                  <td className="py-2 text-right">{qtd(l.saldoAnterior, unidade)}</td>
                  <td className={`py-2 text-right font-bold ${Number(l.quantidade) < 0 ? "text-red-700" : "text-green-700"}`}>{Number(l.quantidade) > 0 ? "+" : ""}{qtd(l.quantidade, unidade)}{l.custoCents !== null && <span className="block text-[11px] font-normal text-[#71717A]">{reais(l.custoCents)}</span>}</td>
                  <td className="py-2 text-right font-semibold">{qtd(l.saldoPosterior, unidade)}</td>
                  <td className="px-3 py-2 text-xs">{l.usuario}<br /><span className="text-[#71717A]">{l.local}{l.lote ? ` · lote ${l.lote}` : ""}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
