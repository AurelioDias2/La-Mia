"use client";

import Link from "next/link";
import { useState } from "react";
import { Alerta, Btn, Campo, Card, R$, brData, hora, inputCls, postar } from "@/components/enc/ui";

type Previa = { erros: string[]; itens: { pedido: { dataIso: string; minutos: number; nome: string; telefone: string | null; produto: string; sabores: { nome: string; quantidade: number }[]; cookao: { quantidade: number; tamanhoCm: number | null; massa: string | null; recheio: string | null; saboresTexto: string | null; frutas: boolean } | null; embalagem: string | null; totalCents: number | null; pagoCents: number | null; palavraChave: string | null; avisos: string[] }; plano: { calculadoCents: number; erros: string[]; notas: string[] }; duplicada: { id: string; number: number } | null; divergencia: { cardapioCents: number; informadoCents: number } | null }[] };
type Resultado = { criadas: { numero: number; id: string; cliente: string; dataIso: string; minutos: number; totalCents: number; pagoCents: number; saldoCents: number; palavraChave: string | null; situacao: string }[]; puladas: { cliente: string; dataIso: string; numeroExistente: number }[] };

const PRODUTO: Record<string, string> = { MINI: "Mini cookies 10 g", COOKIE65: "Cookies 65 g", COOKAO: "Cookão" };

export function Importar() {
  const [texto, setTexto] = useState("");
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [res, setRes] = useState<Resultado | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function conferir() {
    setBusy(true); setErro(null); setRes(null);
    const r = await postar("/api/encomendas/importar", { texto });
    setBusy(false);
    if (!r.ok) return setErro(r.erro);
    setPrevia(r.dados);
  }
  async function cadastrar() {
    if (!window.confirm("Cadastrar essas encomendas agora? As que já existem são puladas (nada é duplicado nem apagado).")) return;
    setBusy(true); setErro(null);
    const r = await postar("/api/encomendas/importar", { texto, confirmar: true });
    setBusy(false);
    if (!r.ok) return setErro(r.erro);
    setRes(r.dados); setPrevia(null);
  }
  const novas = previa?.itens.filter((i) => !i.duplicada).length ?? 0;

  return (
    <div className="space-y-4">
      <Alerta tipo="info" titulo="Cadastrar encomendas já combinadas">Cole abaixo a lista no formato “data → horário e nome → WhatsApp, produto, sabores, valores”. Primeiro você confere o que o sistema entendeu; só depois cadastra. Datas, horários, valores e palavras-chave ficam exatamente como informados; nenhum pagamento é inventado; quem não tem palavra-chave ganha uma exclusiva.</Alerta>
      <Card className="space-y-3">
        <Campo rotulo="Lista de encomendas"><textarea className={`${inputCls} min-h-[260px] py-2 font-mono text-xs`} value={texto} onChange={(e) => { setTexto(e.target.value); setPrevia(null); setRes(null); }} placeholder={"07/12/2026 – SEGUNDA-FEIRA\n18h30 – Nome do cliente\nWhatsApp: (98) 99999-9999\nProduto: 150 Mini Cookies de 10g.\n* 50 Tradicionais.\n* 50 Red Velvet.\n* 50 Triplo Chocolate.\nValor total: R$ 270,00.\nValor pago: R$ 135,00."} /></Campo>
        <div className="flex flex-wrap gap-2"><Btn variante="primario" disabled={busy || texto.trim().length < 10} onClick={conferir}>{busy ? "Lendo…" : "Conferir o que o sistema entendeu"}</Btn></div>
        {erro && <Alerta tipo="erro">{erro}</Alerta>}
      </Card>

      {previa && (
        <div className="space-y-3">
          {previa.erros.length > 0 && <Alerta tipo="erro">{previa.erros.join(" ")}</Alerta>}
          {previa.itens.map((i, n) => {
            const p = i.pedido;
            return (
              <Card key={n} className="space-y-1 text-sm">
                <p><b>{brData(p.dataIso)} às {hora(p.minutos)}</b> · {p.nome} {p.telefone ? "" : <span className="text-amber-800">(sem telefone informado)</span>}</p>
                <p className="text-gray-700">{PRODUTO[p.produto]}{p.sabores.length ? `: ${p.sabores.map((s) => `${s.quantidade} ${s.nome}`).join(" · ")}` : ""}{p.cookao ? `: ${p.cookao.quantidade} un · ${p.cookao.tamanhoCm ?? "?"} cm · ${p.cookao.saboresTexto ? `sabores ${p.cookao.saboresTexto}` : `massa ${p.cookao.massa ?? "?"}, recheio ${p.cookao.recheio ?? "?"}`} · ${p.cookao.frutas ? "com" : "sem"} frutas` : ""}{p.embalagem ? ` · embalagem: ${p.embalagem}` : ""}</p>
                <p>Total <b>{p.totalCents !== null ? R$(p.totalCents) : "—"}</b> · pago <b>{R$(p.pagoCents ?? 0)}</b> · falta <b>{p.totalCents !== null ? R$(Math.max(0, p.totalCents - (p.pagoCents ?? 0))) : "—"}</b> · palavra-chave: {p.palavraChave ?? "o sistema cria uma"}</p>
                {i.divergencia && <p className="text-amber-800">O cardápio calcula {R$(i.divergencia.cardapioCents)}, mas vale o valor informado ({R$(i.divergencia.informadoCents)}).</p>}
                {[...p.avisos, ...i.plano.notas, ...i.plano.erros].map((a, k) => <p key={k} className="text-amber-800">⚠ {a}</p>)}
                {i.duplicada ? <p className="font-semibold text-red-700">Já cadastrada (nº {i.duplicada.number}) — será pulada. <Link className="underline" href={`/encomendas/${i.duplicada.id}`}>abrir</Link></p> : <p className="font-semibold text-emerald-700">Nova — será cadastrada.</p>}
              </Card>
            );
          })}
          <Btn variante="primario" disabled={busy || novas === 0 || previa.erros.length > 0} onClick={cadastrar}>{busy ? "Cadastrando…" : `Cadastrar ${novas} encomenda${novas === 1 ? "" : "s"}`}</Btn>
        </div>
      )}

      {res && (
        <Card className="space-y-2 text-sm">
          <p className="font-semibold text-emerald-700">{res.criadas.length} encomenda{res.criadas.length === 1 ? "" : "s"} cadastrada{res.criadas.length === 1 ? "" : "s"}.</p>
          <ul className="space-y-1">{res.criadas.map((c) => <li key={c.id}><Link className="font-semibold text-[#651D35] underline" href={`/encomendas/${c.id}`}>nº {c.numero}</Link> · {brData(c.dataIso)} {hora(c.minutos)} · {c.cliente} · {R$(c.totalCents)} (pago {R$(c.pagoCents)}, falta {R$(c.saldoCents)}) · 🔑 {c.palavraChave}</li>)}</ul>
          {res.puladas.length > 0 && <p className="text-amber-800">Puladas (já existiam): {res.puladas.map((p) => `${p.cliente} (nº ${p.numeroExistente})`).join(", ")}.</p>}
          <Link href="/encomendas/impressao" className="inline-block font-semibold text-[#651D35] underline">Ir para a impressão de comandas</Link>
        </Card>
      )}
    </div>
  );
}
