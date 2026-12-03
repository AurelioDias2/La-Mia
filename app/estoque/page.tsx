"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BuscaItem } from "@/components/estoque/BuscaItem";
import { api, horaBR, qtd, ROTULO_MOV } from "@/components/estoque/util";
import { useNivel } from "@/components/estoque/NivelContext";

type Inicio = {
  dia: string; totalAlertas: number; zerados: number; contagensAbertas: number; pedidosAtrasados: number; lotesVencendo: number;
  reposicao: { itemId: string; nome: string; unidade: string; disponivel: string; minimo: string; zerado: boolean; fornecedor: string | null; pedidoAberto: { numero: number; pendente: string; atrasado: boolean }[]; lotesPossiveis: number | null }[];
  producaoDeHoje: { id: string; numero: number; status: string; produto: string; lotes: number; previsto: string; unidade: string; faltas: { nome?: string; texto?: string }[] | null }[];
  eventos: { id: string; item: string; unidade: string; quantity: string; kind: string; motivo: string | null; quando: string; usuario: string }[];
};
const STATUS: Record<string, string> = { PLANEJADA: "Planejada", APROVADA: "Aprovada (insumos reservados)", PENDENTE_FALTA: "Pendente: falta insumo", CONCLUIDA: "Concluída", CANCELADA: "Cancelada" };

export default function InicioEstoque() {
  const router = useRouter();
  const { producao } = useNivel();
  const [d, setD] = useState<Inicio | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => { void api<Inicio>("inicio").then((r) => (r.ok ? setD(r.data) : setErro(r.message))); }, []);

  const atalhos = [
    { href: "/estoque/movimentar?aba=entrada", rotulo: "Entrada", icone: "⬇️" },
    { href: "/estoque/movimentar?aba=saida", rotulo: "Saída", icone: "⬆️" },
    { href: "/estoque/movimentar?aba=baixa", rotulo: "Baixa diária", icone: "📋" },
    ...(producao ? [{ href: "/estoque/producao", rotulo: "Produção", icone: "🧁" }] : []),
  ];

  return (
    <div className="space-y-5">
      <BuscaItem autoFoco onEscolher={(i) => router.push(`/estoque/itens/${i.id}`)} onCodigoNovo={(c) => router.push(`/estoque/itens/novo?codigo=${encodeURIComponent(c)}`)} />
      <div className={`grid gap-3 ${atalhos.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
        {atalhos.map((a) => (
          <Link key={a.href} href={a.href} className="card flex flex-col items-center gap-1 py-5 text-center transition hover:border-vinho-500">
            <span className="text-3xl">{a.icone}</span>
            <span className="text-sm font-semibold text-vinho-500">{a.rotulo}</span>
          </Link>
        ))}
      </div>
      {erro && <p className="card text-sm text-red-700">{erro}</p>}
      {d && (
        <>
          {(d.pedidosAtrasados > 0 || d.lotesVencendo > 0 || d.contagensAbertas > 0) && (
            <div className="card space-y-1 border-amber-300 bg-amber-50 text-sm">
              {d.pedidosAtrasados > 0 && <p>⚠ <Link href="/estoque/compras" className="font-semibold underline">{d.pedidosAtrasados} pedido(s) de compra atrasado(s)</Link></p>}
              {d.lotesVencendo > 0 && <p>⚠ <Link href="/estoque/relatorios?id=validade" className="font-semibold underline">{d.lotesVencendo} lote(s) vencendo em até 7 dias</Link></p>}
              {d.contagensAbertas > 0 && <p>📝 <Link href="/estoque/inventario" className="font-semibold underline">{d.contagensAbertas} contagem(ns) em andamento</Link></p>}
            </div>
          )}

          <section className="card space-y-3">
            <div className="flex items-baseline justify-between">
              <h3 className="font-display text-lg font-semibold text-vinho-500">Precisa repor {d.totalAlertas > 0 && <span className="text-sm text-carvao-500">({d.totalAlertas}{d.zerados > 0 ? `, ${d.zerados} zerado(s)` : ""})</span>}</h3>
              <Link href="/estoque/compras" className="text-xs font-semibold text-vinho-500 hover:underline">Ver compras</Link>
            </div>
            {d.reposicao.length === 0 && <p className="text-sm text-carvao-500">Tudo acima do mínimo. 👍</p>}
            <ul className="divide-y divide-carvao-100">
              {d.reposicao.map((a) => (
                <li key={a.itemId}>
                  <Link href={`/estoque/itens/${a.itemId}`} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{a.nome}</span>
                      <span className="block text-xs text-carvao-500">
                        mínimo {qtd(a.minimo, a.unidade)}{a.fornecedor ? ` · ${a.fornecedor}` : ""}
                        {a.pedidoAberto.length > 0 ? ` · pedido #${a.pedidoAberto[0].numero} (${qtd(a.pedidoAberto[0].pendente, a.unidade)} a chegar${a.pedidoAberto[0].atrasado ? ", ATRASADO" : ""})` : ""}
                      </span>
                    </span>
                    <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${a.zerado ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}>{a.zerado ? "ZERADO" : "BAIXO"} · {qtd(a.disponivel, a.unidade)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section className="card space-y-2">
            <h3 className="font-display text-lg font-semibold text-vinho-500">Produção de hoje</h3>
            {d.producaoDeHoje.length === 0 && <p className="text-sm text-carvao-500">Nenhuma ordem para hoje.</p>}
            {d.producaoDeHoje.map((o) => (
              <Link key={o.id} href="/estoque/producao" className="flex items-center justify-between gap-3 rounded-xl border border-carvao-100 px-3 py-2 text-sm">
                <span><span className="font-semibold">#{o.numero} {o.produto}</span> · {o.lotes} receita(s) → {qtd(o.previsto, o.unidade)}</span>
                <span className={`whitespace-nowrap text-xs font-semibold ${o.status === "PENDENTE_FALTA" ? "text-red-700" : "text-carvao-500"}`}>{STATUS[o.status] ?? o.status}</span>
              </Link>
            ))}
          </section>

          <section className="card space-y-2">
            <h3 className="font-display text-lg font-semibold text-vinho-500">Últimos movimentos</h3>
            {d.eventos.length === 0 && <p className="text-sm text-carvao-500">Ainda não há movimentos.</p>}
            <ul className="divide-y divide-carvao-100 text-sm">
              {d.eventos.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{e.item}</span>
                    <span className="block text-xs text-carvao-500">{ROTULO_MOV[e.kind] ?? e.kind}{e.motivo ? ` · ${e.motivo}` : ""} · {e.usuario} · {horaBR(e.quando)}</span>
                  </span>
                  <span className={`whitespace-nowrap font-semibold ${Number(e.quantity) < 0 ? "text-red-700" : "text-green-700"}`}>{Number(e.quantity) > 0 ? "+" : ""}{qtd(e.quantity, e.unidade)}</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
