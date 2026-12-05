"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CakeSlice, CalendarDays, Receipt, ShieldCheck, Plus, Search } from "lucide-react";
import { Card, Carregando, Selo, chamar, hojeIso, hora, R$ } from "@/components/enc/ui";

type Pend = { chave: string; prioridade: "ALTA" | "MEDIA" | "BAIXA"; titulo: string; href: string };

export function Inicio() {
  const [hoje, setHoje] = useState<any[] | null>(null);
  const [amanha, setAmanha] = useState<any[] | null>(null);
  const [pend, setPend] = useState<Pend[] | null>(null);
  const [aut, setAut] = useState<number | null>(null);
  const [nivel, setNivel] = useState<string>("");

  useEffect(() => {
    const h = hojeIso(), a = hojeIso(1);
    chamar(`/api/encomendas?de=${h}&ate=${h}`).then((r) => r.ok && setHoje(r.dados.itens));
    chamar(`/api/encomendas?de=${a}&ate=${a}`).then((r) => r.ok && setAmanha(r.dados.itens));
    chamar("/api/encomendas/pendencias").then((r) => r.ok && setPend(r.dados.itens));
    chamar("/api/encomendas/autorizacoes").then((r) => { if (r.ok) { setAut(r.dados.itens.length); setNivel(r.dados.nivel); } });
  }, []);

  const conf = (l: any[] | null) => (l ?? []).filter((e) => e.serviceStatus === "CONFIRMADA").length;
  const urgentes = (pend ?? []).filter((p) => p.prioridade === "ALTA");
  const atalhos = [
    { href: "/encomendas/nova", t: "Nova encomenda", i: <Plus size={22} />, forte: true },
    { href: "/encomendas/comprovantes", t: "Recebi um comprovante", i: <Receipt size={22} /> },
    { href: "/encomendas", t: "Encomendas de hoje", i: <CakeSlice size={22} /> },
    { href: "/encomendas/cronograma", t: "Cronograma", i: <CalendarDays size={22} /> },
    { href: "/encomendas/retirada", t: "Retirada", i: <Search size={22} /> },
    ...(nivel === "ADMIN" ? [{ href: "/encomendas/admin?aba=autorizacoes", t: `Aprovações${aut ? ` (${aut})` : ""}`, i: <ShieldCheck size={22} /> }] : []),
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <h1 className="text-2xl font-semibold">Início</h1>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card><p className="text-xs text-gray-500">Hoje confirmadas</p><p className="text-3xl font-semibold">{hoje ? conf(hoje) : "…"}</p></Card>
        <Card><p className="text-xs text-gray-500">Amanhã confirmadas</p><p className="text-3xl font-semibold">{amanha ? conf(amanha) : "…"}</p></Card>
        <Card><p className="text-xs text-gray-500">Pendências urgentes</p><p className={`text-3xl font-semibold ${urgentes.length ? "text-red-700" : ""}`}>{pend ? urgentes.length : "…"}</p></Card>
        <Card><p className="text-xs text-gray-500">Saldo a receber hoje</p><p className="text-3xl font-semibold">{hoje ? R$(hoje.filter((e) => e.serviceStatus === "CONFIRMADA").reduce((s, e) => s + e.fin.saldoCents, 0)) : "…"}</p></Card>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {atalhos.map((a) => (
          <Link key={a.href} href={a.href} className={`flex min-h-[64px] items-center gap-3 rounded-xl border px-4 text-sm font-semibold transition ${a.forte ? "border-[#651D35] bg-[#651D35] text-white hover:bg-[#531629]" : "border-[#E5E7EB] bg-white hover:border-[#651D35]/40"}`}>{a.i}{a.t}</Link>
        ))}
      </div>
      <section className="space-y-2" aria-label="Precisa de atenção">
        <div className="flex items-center justify-between"><h2 className="font-semibold">Precisa de atenção</h2><Link href="/encomendas/pendencias" className="text-sm font-semibold text-[#651D35]">Ver todas</Link></div>
        {pend === null ? <Carregando /> : pend.length === 0 ? <Card><p className="text-sm text-gray-600">Nenhuma pendência. Tudo em dia.</p></Card> : pend.slice(0, 6).map((p) => (
          <Link key={p.chave} href={p.href}><Card className="mb-2 flex items-center gap-3 transition hover:border-[#651D35]/40"><Selo tom={p.prioridade === "ALTA" ? "vermelho" : p.prioridade === "MEDIA" ? "ambar" : "cinza"}>{p.prioridade === "ALTA" ? "Urgente" : "Atenção"}</Selo><span className="text-sm">{p.titulo}</span></Card></Link>
        ))}
      </section>
      {hoje && hoje.filter((e) => e.serviceStatus === "CONFIRMADA").length > 0 && (
        <section className="space-y-2" aria-label="Retiradas de hoje"><h2 className="font-semibold">Retiradas de hoje</h2>
          {hoje.filter((e) => e.serviceStatus === "CONFIRMADA").map((e) => <Link key={e.id} href={`/encomendas/${e.id}`}><Card className="mb-2 flex flex-wrap items-center justify-between gap-2"><span className="text-sm"><b>{hora(e.pickupMin)}</b> · {e.customerName}</span><span className={`text-xs font-bold ${e.fin.quitado ? "text-emerald-700" : "text-amber-800"}`}>{e.fin.quitado ? "PAGA" : `Falta ${R$(e.fin.saldoCents)}`}</span></Card></Link>)}
        </section>
      )}
    </div>
  );
}
