"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alerta, Btn, Campo, Card, Carregando, R$, Selo, Vazio, brData, chamar, cx, inputCls, postar } from "@/components/enc/ui";
import { ConferirPagamento, ROTULO_ESTADO } from "@/components/enc/ConferirPagamento";

type Cand = { id: string; number: number; customerName: string | null; pickupDate: string | null; totalCents: number; entradaFaltanteCents: number; saldoCents: number; serviceStatus: string; motivos: string[] };
type Linha = { id: string; state: string; amountCents: number; method: string; payerName: string | null; transactionId: string | null; scheduled: boolean; senderPhone: string | null; note: string | null; createdAt: string; attachmentId: string | null; attachmentMime: string | null; order: { id: string; number: number; customerName: string | null; pickupDate: string | null } | null };

function Vincular({ p, onFeito }: { p: Linha; onFeito: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState("");
  const [cands, setCands] = useState<Cand[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const buscar = useCallback(async (b: string) => {
    const r = await postar(`/api/encomendas/comprovantes/${p.id}`, { acao: "buscar", busca: b || null });
    if (r.ok) setCands(r.dados.candidatas); else setErro(r.erro);
  }, [p.id]);
  useEffect(() => { if (aberto && cands === null) buscar(""); }, [aberto, cands, buscar]);
  if (!aberto) return <Btn variante="primario" onClick={() => setAberto(true)}>Vincular à encomenda</Btn>;
  return (
    <div className="mt-2 w-full space-y-2 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3">
      <div className="flex gap-2"><input className={inputCls} placeholder="Buscar por nome, telefone ou nº da encomenda" value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => e.key === "Enter" && buscar(busca)} /><Btn onClick={() => buscar(busca)}>Buscar</Btn></div>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {cands?.length === 0 && <p className="text-sm text-gray-600">Nenhuma encomenda encontrada. Se o cliente ainda não foi cadastrado, cadastre primeiro e depois vincule.</p>}
      {cands?.map((c) => (
        <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-white p-2 text-sm">
          <div><b>nº {c.number}</b> · {c.customerName ?? "sem nome"} · {brData(c.pickupDate)} · {R$(c.totalCents)}<br /><span className="text-xs text-gray-500">{c.motivos.join(" · ")} · falta entrada {R$(c.entradaFaltanteCents)}</span></div>
          <Btn variante="primario" onClick={async () => { const r = await postar(`/api/encomendas/comprovantes/${p.id}`, { acao: "vincular", orderId: c.id }); if (!r.ok) setErro(r.erro); else onFeito(); }}>Vincular</Btn>
        </div>
      ))}
      <Btn variante="fantasma" onClick={() => setAberto(false)}>Fechar</Btn>
    </div>
  );
}

function EditarDados({ p, onFeito }: { p: Linha; onFeito: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState((p.amountCents / 100).toFixed(2).replace(".", ","));
  const [pagador, setPagador] = useState(p.payerName ?? "");
  const [trans, setTrans] = useState(p.transactionId ?? "");
  const [agendado, setAgendado] = useState(p.scheduled);
  const [erro, setErro] = useState<string | null>(null);
  if (!aberto) return <Btn onClick={() => setAberto(true)}>Corrigir dados lidos</Btn>;
  return (
    <div className="mt-2 w-full space-y-2 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3">
      <div className="grid gap-2 sm:grid-cols-3">
        <Campo rotulo="Valor do comprovante (R$)"><input className={inputCls} inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></Campo>
        <Campo rotulo="Nome do pagador"><input className={inputCls} value={pagador} onChange={(e) => setPagador(e.target.value)} /></Campo>
        <Campo rotulo="ID da transação"><input className={inputCls} value={trans} onChange={(e) => setTrans(e.target.value)} /></Campo>
      </div>
      <label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" checked={agendado} onChange={(e) => setAgendado(e.target.checked)} /> Pix agendado (ainda não caiu)</label>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      <div className="flex gap-2"><Btn variante="primario" onClick={async () => { const c = Math.round(Number(valor.replace(/\./g, "").replace(",", ".")) * 100); const r = await postar(`/api/encomendas/comprovantes/${p.id}`, { acao: "editar", amountCents: Number.isFinite(c) ? c : undefined, payerName: pagador || null, transactionId: trans || null, scheduled: agendado }); if (!r.ok) setErro(r.erro); else { setAberto(false); onFeito(); } }}>Salvar</Btn><Btn variante="fantasma" onClick={() => setAberto(false)}>Fechar</Btn></div>
    </div>
  );
}

export function Comprovantes() {
  const [fila, setFila] = useState<Linha[] | null>(null);
  const [nivel, setNivel] = useState("OPERACIONAL");
  const [erro, setErro] = useState<string | null>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [fone, setFone] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ leitura: any; paymentId: string } | null>(null);

  const carregar = useCallback(async () => {
    const r = await chamar("/api/encomendas/comprovantes");
    if (!r.ok) return setErro(r.erro);
    setErro(null); setFila(r.dados.itens); setNivel(r.dados.nivel);
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  async function enviar() {
    if (!arquivo) return setErro("Anexe a foto, o print ou o PDF do comprovante.");
    setEnviando(true); setErro(null); setResultado(null);
    const fd = new FormData(); fd.set("file", arquivo); if (fone.trim()) fd.set("phone", fone);
    const r = await chamar("/api/encomendas/comprovantes", { method: "POST", body: fd });
    setEnviando(false);
    if (!r.ok) return setErro(r.erro);
    setResultado({ leitura: r.dados.leitura, paymentId: r.dados.paymentId });
    setArquivo(null); setFone(""); carregar();
  }

  const soltos = (fila ?? []).filter((x) => !x.order);
  const ligados = (fila ?? []).filter((x) => x.order);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold">Comprovantes</h1>
      <Card className="space-y-3">
        <h2 className="font-semibold">Recebi um comprovante</h2>
        <p className="text-sm text-gray-600">Anexe a foto, o print ou o PDF. O arquivo original é sempre guardado. Ler o comprovante <b>não confirma</b> o pagamento — só a conferência no banco confirma.</p>
        <input type="file" accept="image/*,application/pdf" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} className="block w-full text-sm" aria-label="Arquivo do comprovante" />
        <Campo rotulo="Telefone de quem enviou (opcional, ajuda a achar a encomenda)"><input className={inputCls} inputMode="tel" value={fone} onChange={(e) => setFone(e.target.value)} placeholder="(85) 99999-9999" /></Campo>
        <Btn variante="primario" onClick={enviar} disabled={enviando || !arquivo}>{enviando ? "Guardando…" : "Guardar comprovante"}</Btn>
        {erro && <Alerta tipo="erro">{erro}</Alerta>}
        {resultado && <Alerta tipo="ok" titulo="Comprovante guardado">Ele está na fila abaixo como “não identificado”. Vincule à encomenda correta.{resultado.leitura?.status !== "OK" && " A leitura automática não ficou disponível — confira os valores à mão."}</Alerta>}
      </Card>

      <section className="space-y-2" aria-label="Comprovantes não identificados">
        <h2 className="text-sm font-semibold text-amber-800">Não identificados — sem encomenda ({soltos.length})</h2>
        {fila === null ? <Carregando /> : soltos.length === 0 ? <Vazio titulo="Nenhum comprovante solto">Tudo o que chegou já está ligado a uma encomenda.</Vazio> : soltos.map((p) => <Item key={p.id} p={p} nivel={nivel} onFeito={carregar} />)}
      </section>
      <section className="space-y-2" aria-label="Aguardando conferência">
        <h2 className="text-sm font-semibold text-gray-600">Aguardando conferência no banco ({ligados.length})</h2>
        {ligados.map((p) => <Item key={p.id} p={p} nivel={nivel} onFeito={carregar} />)}
      </section>
    </div>
  );
}

function Item({ p, nivel, onFeito }: { p: Linha; nivel: string; onFeito: () => void }) {
  return (
    <Card className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{R$(p.amountCents)} <span className="font-normal text-gray-500">{p.payerName ? `· ${p.payerName}` : ""}</span></p>
          <p className="text-xs text-gray-500">Recebido em {new Date(p.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}{p.senderPhone ? ` · tel. ${p.senderPhone}` : ""}{p.transactionId ? ` · ID ${p.transactionId}` : ""}</p>
          {p.order && <p className="text-sm">Encomenda <Link className="font-semibold text-[#651D35] underline" href={`/encomendas/${p.order.id}`}>nº {p.order.number}</Link> · {p.order.customerName}</p>}
        </div>
        <div className="flex flex-wrap gap-1"><Selo tom={p.state === "DIVERGENTE" ? "vermelho" : p.state === "AGUARDANDO_BANCO" ? "azul" : "ambar"}>{ROTULO_ESTADO[p.state] ?? p.state}</Selo>{p.scheduled && <Selo tom="ambar">Pix agendado</Selo>}{p.amountCents === 0 && <Selo tom="vermelho">Valor não lido</Selo>}</div>
      </div>
      <div className={cx("flex flex-wrap items-center gap-2")}>
        {p.attachmentId && <a className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[#651D35] underline" href={`/api/encomendas/arquivos/${p.attachmentId}`} target="_blank" rel="noreferrer">Ver comprovante original</a>}
        {!p.order && <Vincular p={p} onFeito={onFeito} />}
        <EditarDados p={p} onFeito={onFeito} />
        {p.order && <ConferirPagamento p={{ id: p.id, state: p.state, amountCents: p.amountCents, method: p.method, scheduled: p.scheduled }} nivel={nivel} onFeito={onFeito} />}
      </div>
    </Card>
  );
}
