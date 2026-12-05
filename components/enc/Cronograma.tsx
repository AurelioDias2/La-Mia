"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Alerta, Btn, Card, Carregando, Painel, Selo, Vazio, brData, chamar, hojeIso, inputCls, postar, somaDias } from "@/components/enc/ui";
import { CartaoEncomenda, type Linha } from "@/components/enc/CartaoEncomenda";
import { DetalheEncomenda } from "@/components/enc/DetalheEncomenda";

type Crono = { data: string; texto: string; confirmadas: number; bloqueadas: { id: string; number: number; customerName: string | null }[]; pendentes: Linha[]; ultimaCopia: { versao: number; em: string; por: string } | null; desatualizado: boolean };
type Prod = { data: string; texto: string; pedidos: number };

export function Cronograma() {
  const sp = useSearchParams();
  const router = useRouter();
  const data = sp.get("data") ?? hojeIso();
  const [c, setC] = useState<Crono | null>(null);
  const [p, setP] = useState<Prod | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [aba, setAba] = useState<"cronograma" | "producao">("cronograma");

  const carregar = useCallback(async () => {
    const [a, b] = await Promise.all([chamar(`/api/encomendas/cronograma?data=${data}`), chamar(`/api/encomendas/producao?data=${data}`)]);
    if (!a.ok) return setErro(a.erro);
    setErro(null); setC(a.dados); if (b.ok) setP(b.dados);
  }, [data]);
  useEffect(() => { setC(null); carregar(); }, [carregar]);

  const ir = (d: string) => router.replace(`/encomendas/cronograma?data=${d}`);

  /** Copiar/enviar registra a versão — mas copiar NÃO significa que foi enviado ao grupo. */
  async function registrar() {
    const r = await postar("/api/encomendas/cronograma", { data });
    if (!r.ok) return setErro(r.erro);
    setMsg(r.dados.nova ? `Versão ${r.dados.versao} registrada.` : `Nada mudou desde a versão ${r.dados.versao}.`);
    carregar();
  }
  async function copiar(texto: string) {
    try { await navigator.clipboard.writeText(texto); setMsg("Texto copiado."); } catch { setMsg("Não consegui copiar sozinho. Selecione o texto e copie."); }
    if (aba === "cronograma") await registrar();
  }
  const whats = (texto: string) => { window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank", "noopener"); if (aba === "cronograma") registrar(); };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold">Cronograma e produção</h1>
      <div className="flex flex-wrap items-center gap-2">
        <Btn onClick={() => ir(somaDias(data, -1))} aria-label="Dia anterior">←</Btn>
        <input type="date" className={`${inputCls} max-w-[11rem]`} value={data} onChange={(e) => e.target.value && ir(e.target.value)} aria-label="Data" />
        <Btn onClick={() => ir(somaDias(data, 1))} aria-label="Próximo dia">→</Btn>
        <Btn onClick={() => ir(hojeIso())}>Hoje</Btn>
        <Btn onClick={() => ir(hojeIso(1))}>Amanhã</Btn>
      </div>
      <div className="flex gap-1 border-b border-[#E5E7EB]" role="tablist">
        {([["cronograma", "Cronograma (para o grupo)"], ["producao", "Resumo de produção"]] as const).map(([k, r]) => (
          <button key={k} role="tab" aria-selected={aba === k} onClick={() => setAba(k)} className={`min-h-[44px] border-b-2 px-4 text-sm font-semibold ${aba === k ? "border-[#651D35] text-[#651D35]" : "border-transparent text-gray-600"}`}>{r}</button>
        ))}
      </div>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {msg && <Alerta tipo="ok">{msg}</Alerta>}
      {!c ? <Carregando /> : (
        <>
          {aba === "cronograma" && (
            <>
              {c.desatualizado && <Alerta tipo="aviso" titulo="Cronograma desatualizado">Algo mudou nas encomendas depois da última cópia (versão {c.ultimaCopia?.versao}). Copie e envie de novo para o grupo.</Alerta>}
              {c.ultimaCopia ? <p className="text-xs text-gray-500">Última versão registrada: nº {c.ultimaCopia.versao}, em {new Date(c.ultimaCopia.em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}, por {c.ultimaCopia.por}. Copiar não prova que foi enviado ao grupo.</p> : <p className="text-xs text-gray-500">Este cronograma ainda não foi copiado.</p>}
              {c.bloqueadas.length > 0 && <Alerta tipo="aviso" titulo="Fora do cronograma até a autorização">{c.bloqueadas.map((b) => `nº ${b.number} ${b.customerName ?? ""}`).join(" · ")} — têm regra pendente de autorização da Administração.</Alerta>}
              {c.confirmadas === 0 ? <Vazio titulo={`Nenhuma encomenda confirmada para ${brData(c.data)}`}>Só encomendas confirmadas (entrada paga ou autorizada) entram aqui.</Vazio> : (
                <Card className="space-y-3">
                  <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed" aria-label="Texto do cronograma">{c.texto}</pre>
                  <div className="flex flex-wrap gap-2"><Btn variante="primario" onClick={() => copiar(c.texto)}>Copiar cronograma</Btn><Btn onClick={() => whats(c.texto)}>Abrir no WhatsApp</Btn></div>
                </Card>
              )}
              {c.pendentes.length > 0 && (
                <section className="space-y-2" aria-label="Pendentes do dia">
                  <h2 className="text-sm font-semibold text-amber-800">Pendentes — não entram no cronograma ({c.pendentes.length})</h2>
                  {c.pendentes.map((e) => <CartaoEncomenda key={e.id} e={e} onAbrir={() => setAberto(e.id)} />)}
                </section>
              )}
            </>
          )}
          {aba === "producao" && (p && p.pedidos > 0 ? (
            <Card className="space-y-3">
              <div className="flex items-center gap-2"><Selo tom="cinza">{p.pedidos} encomenda(s)</Selo><span className="text-xs text-gray-500">Sem valores — só o que produzir.</span></div>
              <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{p.texto}</pre>
              <div className="flex flex-wrap gap-2"><Btn variante="primario" onClick={() => copiar(p.texto)}>Copiar resumo</Btn><Btn onClick={() => whats(p.texto)}>Abrir no WhatsApp</Btn></div>
            </Card>
          ) : <Vazio titulo="Nada para produzir neste dia" />)}
          <Link href="/encomendas" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[#651D35]">← Voltar às encomendas</Link>
        </>
      )}
      <Painel aberto={!!aberto} onFechar={() => setAberto(null)} titulo="Detalhes da encomenda">{aberto && <DetalheEncomenda id={aberto} onMudou={carregar} onFechar={() => setAberto(null)} />}</Painel>
    </div>
  );
}
