"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type Destinatario = { id: string; nome: string; phone: string; whatsapp: string; enviado: boolean; enviadoEm: string | null; enviadoPor: string | null };
type Status = { dataIso: string; fechada: boolean; fechadaPor: string | null; fechadaEm: string | null; texto: string; quantidade: number; destinatarios: Destinatario[]; pendente: boolean };

const br = (iso: string) => iso.split("-").reverse().join("/");
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

/** Depois de abrir o caixa: a agenda do dia seguinte já está fechada; o atendente envia a lista a cada destinatário e marca como enviada. */
export default function EncomendasAmanha() {
  const [st, setSt] = useState<Status | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aberto, setAberto] = useState<Set<string>>(new Set());
  const [copiado, setCopiado] = useState(false);

  const carregar = useCallback(async () => {
    const r = await fetch("/api/delivery/encomendas-amanha");
    if (!r.ok) { setErro((await r.json().catch(() => null))?.message ?? "Não foi possível carregar a lista."); return; }
    setSt(await r.json());
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  async function marcar(d: Destinatario) {
    if (!st) return;
    setOcupado(d.id); setErro(null);
    const r = await fetch("/api/delivery/encomendas-amanha", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dataIso: st.dataIso, recipientId: d.id }) });
    setOcupado(null);
    if (!r.ok) { setErro((await r.json().catch(() => null))?.message ?? "Não foi possível registrar o envio."); return; }
    setSt(await r.json());
  }

  async function copiar() {
    if (!st) return;
    try { await navigator.clipboard.writeText(st.texto); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { setErro("Não consegui copiar. Selecione o texto e copie."); }
  }

  if (!st) return erro ? <p role="alert" className="card text-sm text-vinho-500">{erro}</p> : <p className="text-carvao-500">Carregando…</p>;
  const semDestino = st.destinatarios.length === 0;
  const faltam = st.destinatarios.filter((d) => !d.enviado);

  return (
    <div className="space-y-4">
      <div className="card space-y-1">
        <h1 className="font-display text-xl font-semibold text-vinho-500">Encomendas de {br(st.dataIso)}</h1>
        <p className="text-sm text-carvao-700">
          {st.fechada ? <>A agenda desse dia está <b>fechada</b> desde {st.fechadaEm ? quando(st.fechadaEm) : ""} (caixa aberto por {st.fechadaPor}). Novas encomendas e mudanças nesse dia, só pela Administração.</> : <>A agenda desse dia ainda não foi fechada — ela fecha quando o caixa do Delivery é aberto.</>}
        </p>
        <p className="text-sm text-carvao-700">{st.quantidade === 0 ? "Nenhuma encomenda registrada para esse dia." : `${st.quantidade} encomenda${st.quantidade > 1 ? "s" : ""} nessa lista.`}</p>
      </div>

      {st.fechada && (
        <div className={`rounded-2xl border-2 p-4 ${faltam.length ? "border-vinho-500 bg-vinho-50" : "border-green-300 bg-green-50"}`}>
          {semDestino ? (
            <p className="text-sm font-semibold text-vinho-500">Nenhum destinatário cadastrado. A Administração cadastra em Encomendas → Administração.</p>
          ) : faltam.length === 0 ? (
            <p className="text-sm font-semibold text-green-800">✅ Lista enviada para todos. Obrigado!</p>
          ) : (
            <p className="text-sm font-semibold text-vinho-500">Falta enviar a lista para {faltam.map((d) => d.nome).join(" e ")}. Toque em “Abrir WhatsApp”, envie a mensagem e depois marque “Já enviei”.</p>
          )}
          <ul className="mt-3 space-y-2">
            {st.destinatarios.map((d) => (
              <li key={d.id} className="rounded-xl border border-carvao-100 bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-carvao-900">{d.nome}</span>
                  {d.enviado ? <span className="text-xs font-bold text-green-800">✅ Enviada por {d.enviadoPor}{d.enviadoEm ? ` · ${quando(d.enviadoEm)}` : ""}</span> : <span className="text-xs font-bold text-crosta-600">Falta enviar</span>}
                </div>
                {!d.enviado && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <a href={d.whatsapp} target="_blank" rel="noreferrer" onClick={() => setAberto((p) => new Set(p).add(d.id))} className="btn-primary px-3 py-2 text-sm">Abrir WhatsApp de {d.nome}</a>
                    <button type="button" disabled={ocupado === d.id || !aberto.has(d.id)} onClick={() => marcar(d)} className="rounded-lg border border-vinho-500 px-3 py-2 text-sm font-semibold text-vinho-500 disabled:opacity-40">{ocupado === d.id ? "Registrando…" : "Já enviei"}</button>
                    {!aberto.has(d.id) && <span className="self-center text-xs text-carvao-500">Abra o WhatsApp primeiro.</span>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {erro && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{erro}</p>}

      <div className="card space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-vinho-500">Mensagem que será enviada</p>
          <button type="button" onClick={copiar} className="rounded-lg border border-carvao-100 px-3 py-1.5 text-xs font-semibold text-carvao-700">{copiado ? "Copiado ✓" : "Copiar texto"}</button>
        </div>
        <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-lg bg-crosta-50 p-3 font-sans text-sm text-carvao-900">{st.texto}</pre>
      </div>

      <Link href="/delivery" className="inline-block text-sm font-semibold text-vinho-500 hover:underline">← Ir para o painel do Delivery</Link>
    </div>
  );
}
