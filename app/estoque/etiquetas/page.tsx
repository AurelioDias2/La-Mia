"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Printer } from "lucide-react";
import { BuscaItem, type ItemBusca } from "@/components/estoque/BuscaItem";
import { api, dataBR, qtd } from "@/components/estoque/util";
import { Erro, Titulo } from "@/components/estoque/ui";

type Etq = { nome: string; codigoInterno: string; codigoBarras: string; lote: string | null; validade: string | null; fabricacao: string | null; aberta: boolean; abertaEm: string | null; qr: string };
type Lote = { id: string; code: string; saldo: string; validadeEfetiva: string | null };

/** Etiqueta com QR e código de barras, gerados aqui no navegador (nada vai pra fora). Imprime direto. */
export default function Etiquetas() {
  const sp = useSearchParams();
  const [item, setItem] = useState<{ id: string; name: string } | null>(null);
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [lotId, setLotId] = useState("");
  const [e, setE] = useState<Etq | null>(null);
  const [qrUrl, setQrUrl] = useState("");
  const [copias, setCopias] = useState(1);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => { const id = sp?.get("item"); if (id) void api<{ item: { id: string; name: string } }>(`itens/${id}`).then((r) => r.ok && setItem({ id: r.data.item.id, name: r.data.item.name })); }, [sp]);
  useEffect(() => {
    setLotes([]); setLotId(""); setE(null);
    if (item) void api<{ lotes: Lote[] }>(`itens/${item.id}`).then((r) => r.ok && setLotes(r.data.lotes));
  }, [item]);
  useEffect(() => {
    if (!item) return;
    void api<Etq>("etiqueta", { corpo: { itemId: item.id, lotId: lotId || null } }).then((r) => (r.ok ? setE(r.data) : setErro(r.message)));
  }, [item, lotId]);
  useEffect(() => {
    if (!e) return;
    void import("qrcode").then((Q) => Q.toDataURL(e.qr, { margin: 0, width: 120 })).then(setQrUrl).catch(() => setQrUrl(""));
    void import("jsbarcode").then((m) => {
      document.querySelectorAll<SVGSVGElement>("svg.etq-barras").forEach((alvo) => {
        try { m.default(alvo, e.codigoBarras, { format: /^\d{13}$/.test(e.codigoBarras) ? "EAN13" : "CODE128", height: 38, displayValue: true, fontSize: 11, margin: 0 }); } catch { m.default(alvo, e.codigoInterno, { format: "CODE128", height: 38, displayValue: true, fontSize: 11, margin: 0 }); }
      });
    });
  }, [e, copias]);

  return (
    <div className="space-y-4">
      <style>{`@media print { body * { visibility: hidden } .area-etiquetas, .area-etiquetas * { visibility: visible } .area-etiquetas { position: absolute; left: 0; top: 0 } }`}</style>
      <Titulo>Etiquetas</Titulo>
      <section className="card space-y-3 print:hidden">
        {item ? <p className="flex items-center justify-between rounded-lg bg-[#F7EEEF] px-3 py-2 text-sm"><b>{item.name}</b><button className="text-xs font-semibold text-[#722F37] underline" onClick={() => setItem(null)}>trocar</button></p> : <BuscaItem placeholder="Escolha o item" onEscolher={(i: ItemBusca) => setItem({ id: i.id, name: i.name })} />}
        {lotes.length > 0 && <label className="block"><span className="field-label">Lote (opcional)</span><select className="field-input" value={lotId} onChange={(ev) => setLotId(ev.target.value)}><option value="">Sem lote</option>{lotes.map((l) => <option key={l.id} value={l.id}>{l.code} · {qtd(l.saldo)}{l.validadeEfetiva ? ` · vence ${dataBR(l.validadeEfetiva)}` : ""}</option>)}</select></label>}
        <label className="block w-32"><span className="field-label">Cópias</span><input type="number" min={1} max={60} className="field-input" value={copias} onChange={(ev) => setCopias(Math.max(1, Math.min(60, Number(ev.target.value) || 1)))} /></label>
        <Erro>{erro}</Erro>
        <button className="btn-primary inline-flex items-center gap-2" disabled={!e} onClick={() => window.print()}><Printer className="h-4 w-4" />Imprimir</button>
      </section>
      {e && (
        <div className="area-etiquetas flex flex-wrap gap-3">
          {Array.from({ length: copias }).map((_, i) => (
            <div key={i} className="w-[300px] break-inside-avoid rounded-lg border-2 border-black bg-white p-3 text-black">
              <p className="text-sm font-bold leading-tight">{e.nome}</p>
              <div className="mt-2 flex items-start gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {qrUrl && <img src={qrUrl} alt="QR do item" width={84} height={84} />}
                <div className="text-[11px] leading-snug">
                  <p>Cód.: <b>{e.codigoInterno}</b></p>
                  {e.lote && <p>Lote: <b>{e.lote}</b></p>}
                  {e.validade && <p>Validade: <b>{dataBR(e.validade)}</b></p>}
                  {e.fabricacao && <p>Fab.: {dataBR(e.fabricacao)}</p>}
                  {e.aberta && <p className="font-bold">ABERTA em {dataBR(e.abertaEm)}</p>}
                </div>
              </div>
              <svg className="etq-barras mt-2 w-full" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
