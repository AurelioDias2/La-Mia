"use client";

import { useEffect, useState } from "react";
import { DocumentoView } from "@/components/DocumentoView";
import { ExportarBotoes } from "@/components/ExportarBotoes";
import type { Documento } from "@/lib/exportacao";

const hojeISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const somaDias = (iso: string, n: number) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);

export default function RelatorioDoDia() {
  const [nivel, setNivel] = useState<string | null>(null);
  const [data, setData] = useState(hojeISO());
  const [doc, setDoc] = useState<Documento | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);

  useEffect(() => { fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level)); }, []);

  useEffect(() => {
    if (nivel !== "ADMIN" || !data) return;
    let vivo = true;
    setCarregando(true); setErro(null);
    fetch(`/api/delivery/exportar?${new URLSearchParams({ relatorio: "dia", formato: "json", data })}`)
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!vivo) return;
        if (!r.ok) { setDoc(null); setErro(d?.message ?? "Não foi possível gerar o relatório."); } else setDoc(d.documento);
      })
      .finally(() => vivo && setCarregando(false));
    return () => { vivo = false; };
  }, [nivel, data]);

  if (nivel === null) return <p className="text-carvao-500">Carregando…</p>;
  if (nivel !== "ADMIN") return <p className="text-sm text-carvao-500">Esse relatório é só da Administração.</p>;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-vinho-500">Relatório do dia</h1>
        <p className="text-xs text-carvao-500">Escolha o dia: caixa (abertura e fechamento, com fotos), ocorrências, pedidos errados com fotos, prejuízo, quem errou e quanto cada motoboy fez — com ajuda de combustível e o total a pagar.</p>
      </div>

      <div className="card space-y-2">
        <label className="field-label">Dia do relatório</label>
        <input type="date" className="field-input" value={data} max={hojeISO()} onChange={(e) => e.target.value && setData(e.target.value)} />
        <div className="flex flex-wrap gap-2 text-xs font-semibold">
          <button onClick={() => setData(hojeISO())} className="btn-secondary px-3 py-1">Hoje</button>
          <button onClick={() => setData(somaDias(hojeISO(), -1))} className="btn-secondary px-3 py-1">Ontem</button>
          <button onClick={() => setData(somaDias(data, -1))} className="btn-secondary px-3 py-1">← Dia anterior</button>
          <button onClick={() => setData(somaDias(data, 1))} disabled={data >= hojeISO()} className="btn-secondary px-3 py-1">Dia seguinte →</button>
        </div>
      </div>

      {carregando && <p className="text-sm text-carvao-500">Montando o relatório…</p>}
      {erro && !carregando && <div className="card text-sm text-vinho-500">{erro}</div>}
      {doc && !carregando && (
        <>
          <div className="card">
            <p className="font-display text-lg font-semibold text-vinho-500">{doc.titulo}</p>
            {doc.subtitulo && <p className="text-xs text-carvao-500">{doc.subtitulo}</p>}
          </div>
          <ExportarBotoes params={{ relatorio: "dia", data }} rotulo="Enviar / baixar este relatório (mensagem, PDF ou Excel)" />
          <DocumentoView doc={doc} />
        </>
      )}
    </div>
  );
}
