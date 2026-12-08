"use client";

import { useEffect, useRef, useState } from "react";
import { PhotoCapture } from "@/components/PhotoCapture";
import { lerComandaGratis } from "@/lib/ocr-cliente";
import { CAMPOS_COMANDA, ROTULO_CAMPO, type CampoComanda } from "@/lib/comanda-campos";
import { formatBRL } from "@/lib/money";
import { confirmarAcao } from "@/lib/dialogo";

type Leitura = {
  status: "LIDO" | "PARCIAL" | "FALHOU";
  campos: { orderNumber: string | null; customerName: string | null; address: string | null; neighborhood: string | null; ifoodFeeCents: number | null; dateTime: string | null };
  naoLidos: CampoComanda[];
  qualidadeFoto: "boa" | "ruim" | null;
  origemSugerida?: "IFOOD" | "SITE_PROPRIO" | null;
};
type Bairro = { id: string; name: string; internalFeeCents: number };

const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",");

export function PedidoForm({
  motoboy, routeId, source, onDone, onCancel,
}: {
  motoboy: { id: string; nome: string };
  routeId: string | null;
  source: "IFOOD" | "MANUAL";
  onDone: () => void;
  onCancel: () => void;
}) {
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [lendo, setLendo] = useState(false);
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [f, setF] = useState({ orderNumber: "", customerName: "", address: "", dateTime: "", ifoodFee: "", typedFee: "", manualReason: "", notes: "" });
  const [noSite, setNoSite] = useState(false);
  const [bairroTexto, setBairroTexto] = useState("");
  const [bairro, setBairro] = useState<Bairro | null>(null);
  const [sugestoes, setSugestoes] = useState<Bairro[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const tocouBairro = useRef(false);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  // Foto enviada → lê com IA e preenche. Se falhar, segue manual (a foto continua valendo).
  useEffect(() => {
    if (!fotoId) {
      setLeitura(null);
      return;
    }
    let cancelado = false;
    (async () => {
      setLendo(true);
      try {
        const res = await fetch("/api/delivery/comandas/ler", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ evidenceId: fotoId }) });
        let d = await res.json();
        if (cancelado) return;
        // IA desligada ou sem resposta: tenta a leitura GRATUITA no aparelho (OCR). Se também não der, segue manual.
        if (d.desligada || d.leitura?.status === "FALHOU") {
          const g = await lerComandaGratis(fotoId);
          if (cancelado) return;
          if (!g) { if (d.desligada) return; } else d = g;
        }
        if (!res.ok) throw new Error(d?.message);
        const l: Leitura = d.leitura;
        setLeitura(l);
        setF((x) => ({
          ...x,
          orderNumber: x.orderNumber || l.campos.orderNumber || "",
          customerName: x.customerName || l.campos.customerName || "",
          address: x.address || l.campos.address || "",
          dateTime: x.dateTime || l.campos.dateTime || "",
          // iFood: a taxa é digitada pela atendente (a foto comprova); só o site próprio usa a leitura.
          ifoodFee: x.ifoodFee || (source !== "IFOOD" && l.campos.ifoodFeeCents != null ? reais(l.campos.ifoodFeeCents) : ""),
        }));
        if (!tocouBairro.current && l.campos.neighborhood) {
          setBairroTexto(l.campos.neighborhood);
          const exato = (d.bairro.sugestoes as Bairro[]).find((b) => b.id === d.bairro.exatoId);
          if (exato) selecionar(exato);
          else setSugestoes(d.bairro.sugestoes);
        }
      } catch {
        if (!cancelado) setLeitura({ status: "FALHOU", campos: { orderNumber: null, customerName: null, address: null, neighborhood: null, ifoodFeeCents: null, dateTime: null }, naoLidos: [...CAMPOS_COMANDA], qualidadeFoto: null });
      } finally {
        if (!cancelado) setLendo(false);
      }
    })();
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fotoId]);

  function selecionar(b: Bairro) {
    setBairro(b);
    setBairroTexto(b.name);
    setSugestoes([]);
    if (source === "MANUAL") setF((x) => ({ ...x, typedFee: reais(b.internalFeeCents) }));
  }

  // Busca de bairro enquanto digita (a pessoa sempre escolhe; nunca é automático quando há dúvida).
  useEffect(() => {
    if (bairro && bairro.name === bairroTexto) return;
    const q = bairroTexto.trim();
    if (q.length < 2) { setSugestoes([]); return; }
    const t = setTimeout(async () => {
      const r = await fetch(`/api/delivery/bairros?q=${encodeURIComponent(q)}`);
      if (r.ok) setSugestoes((await r.json()).slice(0, 6));
    }, 250);
    return () => clearTimeout(t);
  }, [bairroTexto, bairro]);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return;
    if (!(await confirmarAcao(`A entrega${f.customerName ? ` de ${f.customerName}` : ""}${bairroTexto.trim() ? ` (${bairroTexto.trim()})` : ""} é realmente para ${motoboy.nome}?`, { titulo: "Confirmar motoboy", botao: `Sim, é para ${motoboy.nome}` }))) return;
    setEnviando(true);
    setErro(null);
    const res = await fetch("/api/delivery/pedidos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        motoboyId: motoboy.id, routeId, source, evidenceId: fotoId,
        orderNumber: f.orderNumber, customerName: f.customerName, address: f.address, dateTime: f.dateTime,
        neighborhoodId: bairro?.id ?? null, neighborhoodRaw: bairroTexto,
        ifoodFee: f.ifoodFee, typedFee: f.typedFee, manualReason: f.manualReason, alreadyInOwnSite: noSite, notes: f.notes,
      }),
    });
    if (res.ok) return onDone();
    setEnviando(false);
    setErro((await res.json().catch(() => null))?.message ?? "Não foi possível registrar.");
  }

  const foraDaTabela = !bairro && bairroTexto.trim().length > 1 && sugestoes.length === 0;
  const pronto =
    !!fotoId && !lendo && bairroTexto.trim().length > 1 &&
    (source === "IFOOD" ? !foraDaTabela || f.typedFee.trim().length > 0 : f.manualReason.trim().length >= 5 && f.typedFee.trim().length > 0);

  return (
    <form onSubmit={enviar} className="card space-y-3">
      <p className="font-semibold text-carvao-900">{source === "IFOOD" ? "Pedido iFood" : "Entrega manual"} — {motoboy.nome}</p>

      <PhotoCapture kind="COMANDA" label="Foto da comanda (obrigatória)" onChange={setFotoId} />

      {lendo && <p className="text-sm text-carvao-500">Lendo a comanda…</p>}
      {leitura?.status === "FALHOU" && (
        <p className="rounded-card bg-crosta-50 p-2 text-xs text-carvao-700">
          Não foi possível realizar a leitura da fotografia. Preencha os dados manualmente — o registro vai para conferência administrativa.
        </p>
      )}
      {leitura && leitura.status !== "FALHOU" && leitura.naoLidos.length > 0 && (
        <div className="space-y-1 rounded-card bg-crosta-50 p-2 text-xs text-carvao-700">
          {leitura.naoLidos.filter((c) => !(source === "IFOOD" && c === "ifoodFee")).map((c) => (
            <p key={c}>Não foi possível identificar {ROTULO_CAMPO[c]} na comanda. Preencha manualmente e revise.</p>
          ))}
        </div>
      )}
      {source === "IFOOD" && leitura?.origemSugerida === "SITE_PROPRIO" && (
        <p className="rounded-card bg-crosta-50 p-2 text-xs font-semibold text-vinho-500">
          Essa comanda parece ser do site próprio (Menudino), não do iFood. Se for, ela já está no relatório do site — confira antes de lançar, pra não contar em dobro.
        </p>
      )}
      {leitura?.qualidadeFoto === "ruim" && <p className="text-xs text-vinho-500">A foto parece ruim (borrada ou cortada). Confira os dados com atenção.</p>}
      {leitura && leitura.status !== "FALHOU" && <p className="text-xs text-carvao-500">Preenchido pela leitura automática — confira antes de salvar.</p>}

      <div className="grid grid-cols-2 gap-2">
        <div><label className="field-label">Nº do pedido</label><input className="field-input" value={f.orderNumber} onChange={set("orderNumber")} /></div>
        <div><label className="field-label">Cliente</label><input className="field-input" value={f.customerName} onChange={set("customerName")} /></div>
      </div>
      <div><label className="field-label">Endereço</label><input className="field-input" value={f.address} onChange={set("address")} /></div>

      <div>
        <label className="field-label">Bairro</label>
        <input
          className="field-input" value={bairroTexto} required
          onChange={(e) => { tocouBairro.current = true; setBairro(null); setBairroTexto(e.target.value); }}
          placeholder="Digite e escolha na lista"
        />
        {sugestoes.length > 0 && (
          <div className="mt-1 overflow-hidden rounded-card border border-carvao-100 bg-white">
            {sugestoes.map((b) => (
              <button type="button" key={b.id} onClick={() => selecionar(b)} className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-crosta-50">
                <span>{b.name}</span><span className="text-carvao-500">{formatBRL(b.internalFeeCents)}</span>
              </button>
            ))}
            <p className="px-3 py-1 text-[11px] text-carvao-500">Toque no bairro certo.</p>
          </div>
        )}
        {bairro && <p className="mt-1 text-xs font-semibold text-oliva-500">Taxa interna (tabela): {formatBRL(bairro.internalFeeCents)}</p>}
        {foraDaTabela && <p className="mt-1 text-xs text-vinho-500">Bairro não cadastrado — o registro fica pendente de conferência.</p>}
      </div>

      {source === "IFOOD" ? (
        <>
          <div><label className="field-label">Taxa de entrega no iFood (R$) — digite o valor</label><input className="field-input" inputMode="decimal" required value={f.ifoodFee} onChange={set("ifoodFee")} placeholder="Ex: 8,50" /><p className="mt-1 text-xs text-carvao-500">A foto da comanda comprova o valor; fica guardada pra conferência.</p></div>
          {foraDaTabela && (
            <div>
              <label className="field-label">Valor do bairro pro motoboy (R$)</label>
              <input className="field-input" inputMode="decimal" value={f.typedFee} onChange={set("typedFee")} />
              <p className="mt-1 text-xs text-carvao-500">Informe o valor desse bairro. Fica marcado como taxa provisória pra Direção avaliar nas Análises; a tabela oficial não muda.</p>
            </div>
          )}
        </>
      ) : (
        <>
          <div><label className="field-label">Valor da entrega (R$)</label><input className="field-input" inputMode="decimal" value={f.typedFee} onChange={set("typedFee")} required /></div>
          <div><label className="field-label">Motivo do lançamento manual</label><textarea className="field-input" rows={2} value={f.manualReason} onChange={set("manualReason")} required /></div>
          <label className="flex items-center gap-2 text-sm text-carvao-700">
            <input type="checkbox" className="h-4 w-4 accent-vinho-500" checked={noSite} onChange={(e) => setNoSite(e.target.checked)} />
            Já está contabilizada no relatório do site próprio
          </label>
        </>
      )}

      {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={enviando || !pronto} className="btn-primary flex-1">{enviando ? "Salvando…" : "Registrar"}</button>
        <button type="button" onClick={onCancel} className="btn-secondary flex-1">Cancelar</button>
      </div>
      {!fotoId && <p className="text-center text-xs text-carvao-500">Envie a foto da comanda pra liberar o botão.</p>}
    </form>
  );
}
