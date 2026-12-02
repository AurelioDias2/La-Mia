"use client";

import { useEffect, useState } from "react";
import { PhotoCapture } from "@/components/PhotoCapture";
import { ORIGENS_PEDIDO } from "@/lib/delivery-labels";

type Motoboy = { id: string; fullName: string; nickname: string | null };
type Pessoa = { nome: string; setor: string | null; funcao: string | null };
const nomeMoto = (m: Motoboy) => m.nickname || m.fullName;
const NAO_IDENT = "__nao";

/**
 * Reenvio rápido. Aberto a partir da própria ENTREGA (o site já traz o pedido), ou pelo atalho quando o pedido original
 * não está cadastrado. A equipe só informa: foto da comanda reimpressa, quantos cookies foram errados, quem errou
 * (ou "Ainda não identificado"), o motoboy do reenvio e a taxa de entrega. A leitura da foto roda depois, em segundo plano.
 */
export function ReenvioRapidoForm({
  pedido, motoboys, onDone, onCancel,
}: {
  pedido: { id: string; numero: string | null; cliente: string | null; motoboyNome: string } | null;
  motoboys: Motoboy[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [qtd, setQtd] = useState("");
  const [quem, setQuem] = useState(NAO_IDENT);
  const [motoboyId, setMotoboyId] = useState("");
  const [taxa, setTaxa] = useState("");
  const [origem, setOrigem] = useState("");
  const [numero, setNumero] = useState("");
  const [cliente, setCliente] = useState("");
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [feito, setFeito] = useState<{ motoboy: string } | null>(null);

  useEffect(() => {
    fetch("/api/delivery/quem-errou").then((r) => (r.ok ? r.json() : [])).then(setPessoas).catch(() => setPessoas([]));
  }, []);

  const pronto = !!fotoId && Number(qtd) >= 1 && !!motoboyId && taxa.trim().length > 0 && (!!pedido || !!origem);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (enviando || !pronto) return;
    setEnviando(true); setErro(null);
    const p = pessoas.find((x) => x.nome === quem);
    const res = await fetch("/api/delivery/reenvios/rapido", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        evidenceId: fotoId, motoboyId, qtyWrong: Number(qtd), reentregaFee: taxa,
        involvedName: quem === NAO_IDENT ? null : quem, sector: p?.setor ?? null,
        ...(pedido ? { originalOrderId: pedido.id } : { origin: origem, originalOrderNumber: numero, customerName: cliente }),
      }),
    });
    const d = await res.json().catch(() => null);
    setEnviando(false);
    if (!res.ok) return setErro(d?.message ?? "Não foi possível registrar o reenvio.");
    // A leitura da foto roda em segundo plano: dispara e não espera.
    fetch(`/api/delivery/reenvios/${d.id}/ler`, { method: "POST", keepalive: true }).catch(() => {});
    setFeito({ motoboy: d.motoboy });
  }

  if (feito) {
    return (
      <div className="card space-y-3 text-center">
        <p className="font-display text-xl font-semibold text-oliva-500">Reenvio registrado</p>
        <p className="text-sm text-carvao-700">O site já avisou a Administração. <b>Agora pode liberar a sacola para {feito.motoboy}.</b></p>
        <button onClick={onDone} className="btn-primary w-full">Concluir</button>
      </div>
    );
  }

  return (
    <form onSubmit={salvar} className="card space-y-3">
      <p className="font-display text-lg font-semibold text-vinho-500">Registrar reenvio</p>
      {pedido ? (
        <p className="rounded-card bg-crosta-50 p-2 text-sm text-carvao-700">
          Pedido {pedido.numero ? `#${pedido.numero} ` : ""}{pedido.cliente ? `· ${pedido.cliente} ` : ""}· saiu com {pedido.motoboyNome}. O site já puxou os dados dele.
        </p>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-carvao-500">Pedido original não cadastrado: diga de onde veio.</p>
          <select className="field-input" value={origem} onChange={(e) => setOrigem(e.target.value)} required>
            <option value="">De onde veio o pedido?</option>
            {Object.entries(ORIGENS_PEDIDO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input className="field-input" placeholder="Nº do pedido (se souber)" value={numero} onChange={(e) => setNumero(e.target.value)} />
            <input className="field-input" placeholder="Cliente (se souber)" value={cliente} onChange={(e) => setCliente(e.target.value)} />
          </div>
        </div>
      )}

      <PhotoCapture kind="COMANDA_REENVIO" label="Foto da comanda reimpressa (obrigatória)" onChange={setFotoId} />

      <div>
        <label className="field-label">Quantos cookies foram errados?</label>
        <input className="field-input" inputMode="numeric" value={qtd} onChange={(e) => setQtd(e.target.value.replace(/\D/g, ""))} placeholder="Ex: 2" />
      </div>

      <div>
        <label className="field-label">Quem errou?</label>
        <select className="field-input" value={quem} onChange={(e) => setQuem(e.target.value)}>
          <option value={NAO_IDENT}>Ainda não identificado</option>
          {pessoas.map((p) => <option key={p.nome} value={p.nome}>{p.nome}{p.setor ? ` — ${p.setor}` : ""}</option>)}
        </select>
        <p className="mt-1 text-xs text-carvao-500">Citar alguém não confirma culpa: a Administração decide depois.</p>
      </div>

      <div>
        <label className="field-label">Motoboy que vai fazer o reenvio (recebe a taxa)</label>
        <select className="field-input" value={motoboyId} onChange={(e) => setMotoboyId(e.target.value)} required>
          <option value="">Escolher…</option>
          {motoboys.map((m) => <option key={m.id} value={m.id}>{nomeMoto(m)}</option>)}
        </select>
      </div>

      <div>
        <label className="field-label">Taxa de entrega do reenvio (R$)</label>
        <input className="field-input" inputMode="decimal" value={taxa} onChange={(e) => setTaxa(e.target.value)} placeholder="Ex: 8,00" />
        <p className="mt-1 text-xs text-carvao-500">É esse valor digitado que vale no fechamento do motoboy.</p>
      </div>

      {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={enviando || !pronto} className="btn-primary flex-1">{enviando ? "Salvando…" : "Salvar reenvio"}</button>
        <button type="button" onClick={onCancel} className="btn-secondary flex-1">Cancelar</button>
      </div>
    </form>
  );
}
