"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, ClipboardCheck, FileText, Search, TrendingDown, LayoutDashboard } from "lucide-react";
import { api, dataBR, horaBR, qtd, ROTULO_MOV } from "@/components/estoque/util";
import { useNivel } from "@/components/estoque/NivelContext";
import { SeloSituacao, Titulo, Vazio } from "@/components/estoque/ui";

type Inicio = {
  dia: string; totalAlertas: number; zerados: number; contagensAbertas: number; pedidosAtrasados: number; lotesVencendo: number; notasPendentes: number;
  baixasPendentes: { dia: string; locationId: string; setor: string; atrasada: boolean }[];
  atencao: { itemId: string; nome: string; situacao: string; disponivel: string; unidade: string }[];
  validades: { lotId: string; itemId: string; item: string; lote: string; validade: string; vencido: boolean; saldo: string; unidade: string }[];
  producaoDeHoje: { id: string; numero: number; status: string; produto: string; lotes: number; previsto: string; unidade: string }[];
  eventos: { id: string; item: string; unidade: string; quantity: string; kind: string; motivo: string | null; quando: string; usuario: string }[];
};
const STATUS: Record<string, string> = { PLANEJADA: "Planejada", APROVADA: "Aprovada (insumos reservados)", PENDENTE_FALTA: "Pendente: falta insumo", CONCLUIDA: "Concluída", CANCELADA: "Cancelada" };

const ACOES = [
  { href: "/estoque/notas", rotulo: "Enviar nota fiscal", dica: "XML, PDF ou foto", icone: FileText },
  { href: "/estoque/movimentar?aba=entrada", rotulo: "Registrar entrada", dica: "Chegou mercadoria", icone: ArrowDownToLine },
  { href: "/estoque/movimentar?aba=saida", rotulo: "Registrar saída", dica: "Uso, degustação, venda", icone: ArrowUpFromLine },
  { href: "/estoque/baixa-diaria", rotulo: "Baixa diária", dica: "Fechar o consumo do dia", icone: ClipboardCheck },
  { href: "/estoque/itens", rotulo: "Consultar estoque", dica: "Saldo, validade e lotes", icone: Search },
  { href: "/estoque/perdas", rotulo: "Registrar perda", dica: "Vencimento, queda, avaria", icone: TrendingDown },
];

export default function InicioEstoque() {
  const { gestor } = useNivel();
  const [d, setD] = useState<Inicio | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => { void api<Inicio>("inicio").then((r) => (r.ok ? setD(r.data) : setErro(r.message))); }, []);

  const pendencias = d ? d.baixasPendentes.length + d.notasPendentes + d.pedidosAtrasados + d.contagensAbertas : 0;
  return (
    <div className="space-y-6">
      <Titulo acao={gestor ? <Link href="/estoque/painel" className="inline-flex items-center gap-2 rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm font-medium hover:bg-[#F1F1F4]"><LayoutDashboard className="h-4 w-4" />Painel</Link> : undefined}>Início</Titulo>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {ACOES.map((a) => {
          const Icone = a.icone;
          return (
            <Link key={a.href} href={a.href} className="group flex items-center gap-3 rounded-xl border border-[#E4E4E7] bg-white p-4 shadow-sm transition hover:border-[#722F37]">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#F7EEEF] text-[#722F37] group-hover:bg-[#722F37] group-hover:text-white"><Icone className="h-5 w-5" /></span>
              <span className="min-w-0"><span className="block text-sm font-semibold">{a.rotulo}</span><span className="block truncate text-xs text-[#71717A]">{a.dica}</span></span>
            </Link>
          );
        })}
      </div>

      {erro && <p role="alert" className="card text-sm text-red-700">{erro}</p>}
      {!d && !erro && <p className="text-sm text-[#71717A]">Carregando…</p>}
      {d && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="card space-y-3 lg:col-span-2">
            <h2 className="text-base font-semibold">Pendências de hoje {pendencias > 0 && <span className="ml-1 rounded-full bg-[#722F37] px-2 py-0.5 text-xs text-white">{pendencias}</span>}</h2>
            {pendencias === 0 && <p className="text-sm text-[#71717A]">Nada pendente. Tudo em dia.</p>}
            <ul className="space-y-1.5 text-sm">
              {d.baixasPendentes.map((b) => <li key={b.dia + b.locationId}><Link className="font-medium underline" href={`/estoque/baixa-diaria?dia=${b.dia}&local=${b.locationId}`}>Baixa diária de {b.setor} — {dataBR(b.dia)}{b.atrasada ? " (atrasada)" : ""}</Link></li>)}
              {d.notasPendentes > 0 && <li><Link className="font-medium underline" href="/estoque/notas?status=EM_CONFERENCIA">{d.notasPendentes} nota(s) fiscal(is) aguardando conferência</Link></li>}
              {d.pedidosAtrasados > 0 && <li><Link className="font-medium underline" href="/estoque/compras">{d.pedidosAtrasados} pedido(s) de compra atrasado(s)</Link></li>}
              {d.contagensAbertas > 0 && <li><Link className="font-medium underline" href="/estoque/inventario">{d.contagensAbertas} contagem(ns) em andamento</Link></li>}
            </ul>
          </section>

          <section className="card space-y-3">
            <div className="flex items-baseline justify-between"><h2 className="text-base font-semibold">Precisa de atenção</h2><Link href="/estoque/itens?situacao=ATENCAO" className="text-xs font-semibold text-[#722F37] hover:underline">Ver todos</Link></div>
            {d.atencao.length === 0 && <Vazio>Nenhum item abaixo do mínimo.</Vazio>}
            <ul className="divide-y divide-[#E4E4E7]">
              {d.atencao.map((a) => (
                <li key={a.itemId}><Link href={`/estoque/itens/${a.itemId}`} className="flex items-center justify-between gap-3 py-2.5"><span className="min-w-0 truncate text-sm font-medium">{a.nome}</span><span className="flex items-center gap-2"><SeloSituacao s={a.situacao} /><span className="text-sm font-semibold">{qtd(a.disponivel, a.unidade)}</span></span></Link></li>
              ))}
            </ul>
          </section>

          <section className="card space-y-3">
            <div className="flex items-baseline justify-between"><h2 className="text-base font-semibold">Validade (próximos 7 dias)</h2><Link href="/estoque/relatorios?id=validade" className="text-xs font-semibold text-[#722F37] hover:underline">Relatório</Link></div>
            {d.validades.length === 0 && <Vazio>Nada vencendo na semana.</Vazio>}
            <ul className="divide-y divide-[#E4E4E7]">
              {d.validades.map((v) => (
                <li key={v.lotId}><Link href={`/estoque/itens/${v.itemId}`} className="flex items-center justify-between gap-3 py-2.5 text-sm"><span className="min-w-0"><span className="block truncate font-medium">{v.item}</span><span className="block text-xs text-[#71717A]">lote {v.lote} · {qtd(v.saldo, v.unidade)}</span></span><span className={`whitespace-nowrap text-xs font-semibold ${v.vencido ? "text-red-700" : "text-amber-700"}`}>{v.vencido ? "VENCIDO " : ""}{dataBR(v.validade)}</span></Link></li>
              ))}
            </ul>
          </section>

          <section className="card space-y-2">
            <h2 className="text-base font-semibold">Produção de hoje</h2>
            {d.producaoDeHoje.length === 0 && <Vazio>Nenhuma ordem para hoje.</Vazio>}
            {d.producaoDeHoje.map((o) => (
              <Link key={o.id} href="/estoque/producao" className="flex items-center justify-between gap-3 rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm"><span><b>#{o.numero} {o.produto}</b> · {qtd(o.previsto, o.unidade)}</span><span className={`whitespace-nowrap text-xs font-semibold ${o.status === "PENDENTE_FALTA" ? "text-red-700" : "text-[#71717A]"}`}>{STATUS[o.status] ?? o.status}</span></Link>
            ))}
          </section>

          <section className="card space-y-2">
            <h2 className="text-base font-semibold">Últimos movimentos</h2>
            {d.eventos.length === 0 && <Vazio>Ainda não há movimentos.</Vazio>}
            <ul className="divide-y divide-[#E4E4E7] text-sm">
              {d.eventos.slice(0, 8).map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0"><span className="block truncate font-medium">{e.item}</span><span className="block text-xs text-[#71717A]">{ROTULO_MOV[e.kind] ?? e.kind}{e.motivo ? ` · ${e.motivo}` : ""} · {e.usuario} · {horaBR(e.quando)}</span></span><span className={`whitespace-nowrap font-semibold ${Number(e.quantity) < 0 ? "text-red-700" : "text-green-700"}`}>{Number(e.quantity) > 0 ? "+" : ""}{qtd(e.quantity, e.unidade)}</span></li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
