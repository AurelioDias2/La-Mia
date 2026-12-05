"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alerta, Btn, Card, Carregando, R$, Vazio, brData, chamar, cx, hojeIso, inputCls, somaDias } from "@/components/enc/ui";
import { CartaoEncomenda, type Linha } from "@/components/enc/CartaoEncomenda";
import { DetalheEncomenda } from "@/components/enc/DetalheEncomenda";
import { Painel } from "@/components/enc/ui";
import { CakeSlice, CalendarDays, Calculator, Plus, Receipt } from "lucide-react";

const ABAS = [["hoje", "Hoje"], ["amanha", "Amanhã"], ["semana", "Esta semana"], ["mes", "Este mês"], ["proximas", "Próximas"], ["calendario", "Calendário"], ["periodo", "Período"]] as const;

function intervalo(aba: string, de: string, ate: string): { de?: string; ate?: string } {
  const h = hojeIso();
  if (aba === "hoje") return { de: h, ate: h };
  if (aba === "amanha") return { de: somaDias(h, 1), ate: somaDias(h, 1) };
  if (aba === "semana") { const dow = new Date(`${h}T00:00:00Z`).getUTCDay(); const ini = somaDias(h, -((dow + 6) % 7)); return { de: ini, ate: somaDias(ini, 6) }; }
  if (aba === "mes") return { de: `${h.slice(0, 7)}-01`, ate: somaDias(`${somaDias(`${h.slice(0, 7)}-01`, 32).slice(0, 7)}-01`, -1) };
  if (aba === "proximas") return { de: h };
  if (aba === "periodo") return { de: de || undefined, ate: ate || undefined };
  return {};
}

export function ListaEncomendas() {
  const sp = useSearchParams();
  const router = useRouter();
  const aba = sp.get("aba") ?? "hoje";
  const [de, setDe] = useState(hojeIso());
  const [ate, setAte] = useState(somaDias(hojeIso(), 7));
  const [mesCal, setMesCal] = useState(hojeIso().slice(0, 7));
  const [diaCal, setDiaCal] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [fAt, setFAt] = useState("");
  const [fPg, setFPg] = useState("");
  const [fProd, setFProd] = useState("");
  const [fFin, setFFin] = useState("");
  const [fProduto, setFProduto] = useState("");
  const [itens, setItens] = useState<Linha[] | null>(null);
  const [equipe, setEquipe] = useState<{ id: string; nome: string }[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [filtros, setFiltros] = useState(false);

  const faixa = useMemo(() => {
    if (aba === "calendario") {
      const ini = `${mesCal}-01`;
      const fim = somaDias(`${somaDias(ini, 32).slice(0, 7)}-01`, -1);
      return diaCal ? { de: diaCal, ate: diaCal } : { de: ini, ate: fim };
    }
    return intervalo(aba, de, ate);
  }, [aba, de, ate, mesCal, diaCal]);

  const carregar = useCallback(async () => {
    const p = new URLSearchParams();
    if (faixa.de) p.set("de", faixa.de);
    if (faixa.ate) p.set("ate", faixa.ate);
    if (q.trim()) p.set("q", q.trim());
    if (fAt) p.set("atendente", fAt);
    if (fPg) p.set("pagamento", fPg);
    if (fProd) p.set("producao", fProd);
    if (fFin) p.set("finalizacao", fFin);
    if (fProduto) p.set("produto", fProduto);
    const r = await chamar(`/api/encomendas?${p}`);
    if (!r.ok) return setErro(r.erro);
    setErro(null); setItens(r.dados.itens);
  }, [faixa, q, fAt, fPg, fProd, fFin, fProduto]);

  useEffect(() => { const t = setTimeout(carregar, q ? 300 : 0); return () => clearTimeout(t); }, [carregar, q]);
  useEffect(() => { chamar("/api/encomendas/funcionarios").then((r) => r.ok && setEquipe(r.dados.itens)); }, []);
  useEffect(() => { const t = setInterval(carregar, 60000); return () => clearInterval(t); }, [carregar]);

  const irPara = (a: string) => { setDiaCal(null); router.replace(`/encomendas?aba=${a}`); };
  const confirmadas = (itens ?? []).filter((e) => e.serviceStatus === "CONFIRMADA");
  const pendentes = (itens ?? []).filter((e) => e.serviceStatus !== "CONFIRMADA");
  const aguardando = pendentes.filter((e) => e.serviceStatus === "AGUARDANDO_PAGAMENTO" || e.serviceStatus === "AGUARDANDO_AUTORIZACAO").length;
  const aReceber = confirmadas.reduce((a, e) => a + e.fin.saldoCents, 0);
  const mostrarData = aba !== "hoje" && aba !== "amanha" && !diaCal;

  // calendário
  const grade = useMemo(() => {
    const ini = `${mesCal}-01`;
    const dow = new Date(`${ini}T00:00:00Z`).getUTCDay();
    const dias = new Date(Date.UTC(Number(mesCal.slice(0, 4)), Number(mesCal.slice(5, 7)), 0)).getUTCDate();
    const cel: (string | null)[] = Array.from({ length: (dow + 6) % 7 }, () => null);
    for (let i = 1; i <= dias; i++) cel.push(`${mesCal}-${String(i).padStart(2, "0")}`);
    return cel;
  }, [mesCal]);
  const porDia = useMemo(() => {
    const m: Record<string, Linha[]> = {};
    for (const e of itens ?? []) if (e.pickupDate) (m[e.pickupDate] ??= []).push(e);
    return m;
  }, [itens]);
  const tituloMes = new Date(`${mesCal}-01T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
  const mudarMes = (n: number) => { const [a, m] = mesCal.split("-").map(Number); const d = new Date(Date.UTC(a, m - 1 + n, 1)); setMesCal(d.toISOString().slice(0, 7)); setDiaCal(null); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Encomendas</h1>
        <div className="flex flex-wrap gap-2">
          <Link href="/encomendas/nova" className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#651D35] px-4 text-sm font-semibold text-white hover:bg-[#531629]"><Plus size={18} />Nova encomenda</Link>
          <Link href="/encomendas/comprovantes" className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-4 text-sm font-semibold hover:bg-[#F7F8FA]"><Receipt size={18} />Recebi um comprovante</Link>
          <Link href="/encomendas/cronograma" className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-4 text-sm font-semibold hover:bg-[#F7F8FA]"><CalendarDays size={18} />Cronograma</Link>
          <Link href="/encomendas/cardapio" className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-4 text-sm font-semibold hover:bg-[#F7F8FA]"><Calculator size={18} />Cardápio e orçamento</Link>
          <Link href="/encomendas/retirada" className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-4 text-sm font-semibold hover:bg-[#F7F8FA]"><CakeSlice size={18} />Retirada</Link>
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-[#E5E7EB]" role="tablist">
        {ABAS.map(([k, r]) => (
          <button key={k} role="tab" aria-selected={aba === k} onClick={() => irPara(k)} className={cx("min-h-[44px] whitespace-nowrap border-b-2 px-4 text-sm font-semibold", aba === k ? "border-[#651D35] text-[#651D35]" : "border-transparent text-gray-600 hover:text-[#20232B]")}>{r}</button>
        ))}
      </div>

      {aba === "periodo" && (
        <div className="flex flex-wrap gap-3"><label className="text-xs font-semibold text-gray-600">De<input type="date" className={cx(inputCls, "mt-1")} value={de} onChange={(e) => setDe(e.target.value)} /></label><label className="text-xs font-semibold text-gray-600">Até<input type="date" className={cx(inputCls, "mt-1")} value={ate} onChange={(e) => setAte(e.target.value)} /></label></div>
      )}

      <div className="grid grid-cols-3 gap-3">
        <Card><p className="text-xs text-gray-500">Confirmadas</p><p className="text-2xl font-semibold">{confirmadas.length}</p></Card>
        <Card><p className="text-xs text-gray-500">Aguardando entrada</p><p className="text-2xl font-semibold">{aguardando}</p></Card>
        <Card><p className="text-xs text-gray-500">Saldo a receber</p><p className="text-2xl font-semibold">{R$(aReceber)}</p></Card>
      </div>

      <div className="flex flex-wrap gap-2">
        <input className={cx(inputCls, "max-w-sm flex-1")} placeholder="Buscar por nome, telefone, nº ou palavra-chave" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar encomenda" />
        <Btn onClick={() => setFiltros(!filtros)}>{filtros ? "Ocultar filtros" : "Filtros"}</Btn>
      </div>
      {filtros && (
        <Card className="grid gap-3 sm:grid-cols-3">
          <select className={inputCls} value={fAt} onChange={(e) => setFAt(e.target.value)} aria-label="Funcionário"><option value="">Todos os funcionários</option>{equipe.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select>
          <select className={inputCls} value={fPg} onChange={(e) => setFPg(e.target.value)} aria-label="Situação do pagamento"><option value="">Qualquer pagamento</option><option value="NAO_PAGO">Não pago</option><option value="COMPROVANTE_RECEBIDO">Comprovante recebido</option><option value="AGUARDANDO_CONFERENCIA">Aguardando conferência</option><option value="PAGAMENTO_DIVERGENTE">Divergente</option><option value="ENTRADA_CONFIRMADA">Entrada confirmada</option><option value="PARCIALMENTE_PAGO">Parcialmente pago</option><option value="INTEGRALMENTE_PAGO">Integralmente pago</option></select>
          <select className={inputCls} value={fProd} onChange={(e) => setFProd(e.target.value)} aria-label="Situação da produção"><option value="">Qualquer produção</option><option value="AGUARDANDO">Aguardando produção</option><option value="EM_PRODUCAO">Em produção</option><option value="PRONTA">Pronta</option></select>
          <select className={inputCls} value={fFin} onChange={(e) => setFFin(e.target.value)} aria-label="Retirada ou entrega"><option value="">Retirada/entrega: todas</option><option value="AGUARDANDO_RETIRADA">Aguardando retirada</option><option value="RETIRADA">Retirada realizada</option><option value="EM_ENTREGA">Em entrega</option><option value="ENTREGUE">Entregue</option></select>
          <select className={inputCls} value={fProduto} onChange={(e) => setFProduto(e.target.value)} aria-label="Produto"><option value="">Todos os produtos</option><option value="COOKAO">Cookão</option><option value="MINI">Mini cookies</option><option value="COOKIE65">Cookies 65 g</option></select>
        </Card>
      )}

      {erro && <Alerta tipo="erro">{erro}</Alerta>}

      {aba === "calendario" && (
        <Card className="space-y-3">
          <div className="flex items-center justify-between"><Btn variante="fantasma" onClick={() => mudarMes(-1)} aria-label="Mês anterior">←</Btn><p className="font-semibold capitalize">{tituloMes}</p><Btn variante="fantasma" onClick={() => mudarMes(1)} aria-label="Próximo mês">→</Btn></div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-gray-500">{["SEG", "TER", "QUA", "QUI", "SEX", "SÁB", "DOM"].map((d) => <div key={d}>{d}</div>)}</div>
          <div className="grid grid-cols-7 gap-1">
            {grade.map((dia, i) => {
              if (!dia) return <div key={i} />;
              const lista = (porDia[dia] ?? []).filter((e) => e.serviceStatus !== "CANCELADA");
              const dom = new Date(`${dia}T00:00:00Z`).getUTCDay() === 0;
              const conf = lista.filter((e) => e.serviceStatus === "CONFIRMADA").length;
              const pend = lista.length - conf;
              return (
                <button key={dia} onClick={() => setDiaCal(diaCal === dia ? null : dia)} className={cx("min-h-[56px] rounded-lg border p-1 text-left text-xs", diaCal === dia ? "border-[#651D35] bg-[#651D35]/5" : "border-[#E5E7EB] bg-white", dom && "bg-gray-50 text-gray-400")} aria-label={`${brData(dia)}: ${lista.length} encomendas${dom ? ", domingo bloqueado" : ""}`}>
                  <span className="font-semibold">{Number(dia.slice(8))}</span>
                  {dom && <span className="block text-[10px]">sem encomendas</span>}
                  {conf > 0 && <span className="mt-0.5 block rounded bg-emerald-50 px-1 text-[10px] font-semibold text-emerald-800">{conf} confirm.</span>}
                  {pend > 0 && <span className="mt-0.5 block rounded bg-amber-50 px-1 text-[10px] font-semibold text-amber-800">{pend} pend.</span>}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-gray-500">Verde = confirmadas · âmbar = pré-encomendas ainda não confirmadas. Toque no dia para ver as encomendas por horário.</p>
        </Card>
      )}

      {itens === null ? <Carregando /> : itens.length === 0 ? (
        <Vazio titulo={aba === "hoje" ? "Nenhuma encomenda para hoje" : "Nenhuma encomenda neste período"}>Use “Nova encomenda” assim que o cliente enviar o formulário — mesmo antes do pagamento.</Vazio>
      ) : (
        <div className="space-y-4">
          {confirmadas.length > 0 && <section aria-label="Confirmadas" className="space-y-2"><h2 className="text-sm font-semibold text-gray-600">Confirmadas ({confirmadas.length})</h2>{confirmadas.map((e) => <CartaoEncomenda key={e.id} e={e} mostrarData={mostrarData} onAbrir={() => setAberto(e.id)} />)}</section>}
          {pendentes.length > 0 && <section aria-label="Pendentes" className="space-y-2"><h2 className="text-sm font-semibold text-amber-800">Pendentes — ainda não confirmadas ({pendentes.length})</h2>{pendentes.map((e) => <CartaoEncomenda key={e.id} e={e} mostrarData={mostrarData} onAbrir={() => setAberto(e.id)} />)}</section>}
        </div>
      )}

      <Painel aberto={!!aberto} onFechar={() => setAberto(null)} titulo="Detalhes da encomenda">
        {aberto && <DetalheEncomenda id={aberto} onMudou={carregar} onFechar={() => setAberto(null)} />}
      </Painel>
    </div>
  );
}
