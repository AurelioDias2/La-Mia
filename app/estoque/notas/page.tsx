"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, FileUp, PencilLine } from "lucide-react";
import { api, dataBR, horaBR } from "@/components/estoque/util";
import { Aviso, Erro, Selo, Titulo, Vazio } from "@/components/estoque/ui";
import { BotaoExcluir } from "@/components/estoque/Solicitar";

type Nota = { id: string; kind: string; status: string; readStatus: string; fornecedor: string | null; numero: string | null; emissao: string | null; criadaEm: string; duplicada: boolean; divergencia: boolean; linhas: number };
const STATUS: Record<string, [string, string]> = { RASCUNHO: ["Rascunho", "bg-zinc-100 text-zinc-700"], EM_CONFERENCIA: ["Em conferência", "bg-amber-100 text-amber-800"], EFETIVADA: ["Entrada feita", "bg-green-100 text-green-800"], CANCELADA: ["Cancelada", "bg-red-100 text-red-800"] };

export default function Notas() {
  const router = useRouter();
  const sp = useSearchParams();
  const [lista, setLista] = useState<Nota[] | null>(null);
  const [status, setStatus] = useState(sp?.get("status") ?? "");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [duplicada, setDuplicada] = useState<{ notaId: string; message: string; arquivo: File } | null>(null);
  const arq = useRef<HTMLInputElement>(null);
  const foto = useRef<HTMLInputElement>(null);

  const carregar = useCallback(async () => {
    const r = await api<{ notas: Nota[] }>(`notas${status ? `?status=${status}` : ""}`);
    if (r.ok) setLista(r.data.notas); else setErro(r.message);
  }, [status]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function enviar(file: File | null, confirmar = false) {
    setEnviando(true); setErro(null); setAviso(null); setDuplicada(null);
    const form = new FormData();
    if (file) form.append("arquivo", file);
    if (confirmar) form.append("confirmarDuplicado", "1");
    const r = await api<{ id: string; readStatus: string; mensagem?: string }>("notas", { form });
    setEnviando(false);
    if (r.status === 409 && (r.data as unknown as { error?: string })?.error === "NOTA_DUPLICADA" && file) {
      setDuplicada({ notaId: (r.data as unknown as { notaId: string }).notaId, message: r.message ?? "", arquivo: file });
      return;
    }
    if (!r.ok) { setErro(r.message); return; }
    // Se a leitura falhou, a nota abre mesmo assim — pra digitar à mão, com o arquivo guardado.
    router.push(`/estoque/notas/${r.data.id}${r.data.mensagem ? `?aviso=${encodeURIComponent(r.data.mensagem)}` : ""}`);
  }

  return (
    <div className="space-y-4">
      <Titulo>Notas fiscais</Titulo>
      <section className="card space-y-3">
        <p className="text-sm text-[#71717A]">Envie o <b>XML</b> (lido sem erro), o <b>PDF</b> ou uma <b>foto</b> da nota. Você confere item por item antes de dar entrada — nada entra no estoque sozinho.</p>
        <div className="grid gap-2 sm:grid-cols-3">
          <button className="btn-primary inline-flex items-center justify-center gap-2" disabled={enviando} onClick={() => arq.current?.click()}><FileUp className="h-4 w-4" />Enviar arquivo (XML/PDF)</button>
          <button className="btn-secondary inline-flex items-center justify-center gap-2" disabled={enviando} onClick={() => foto.current?.click()}><Camera className="h-4 w-4" />Tirar foto da nota</button>
          <button className="btn-secondary inline-flex items-center justify-center gap-2" disabled={enviando} onClick={() => void enviar(null)}><PencilLine className="h-4 w-4" />Digitar manualmente</button>
        </div>
        <input ref={arq} type="file" accept=".xml,.pdf,text/xml,application/xml,application/pdf,image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void enviar(f); }} />
        <input ref={foto} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void enviar(f); }} />
        {enviando && <p className="text-sm text-[#71717A]">Enviando e lendo a nota… pode levar alguns segundos.</p>}
        <Erro>{erro}</Erro>
        {aviso && <Aviso>{aviso}</Aviso>}
        {duplicada && (
          <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
            <p className="font-semibold text-amber-900">Possível nota duplicada</p>
            <p className="text-amber-900">{duplicada.message}</p>
            <div className="flex flex-wrap gap-2">
              <Link href={`/estoque/notas/${duplicada.notaId}`} className="btn-secondary px-3 py-2 text-sm">Abrir a nota que já existe</Link>
              <button className="btn-secondary px-3 py-2 text-sm" onClick={() => void enviar(duplicada.arquivo, true)}>É outra nota — enviar mesmo assim</button>
            </div>
          </div>
        )}
      </section>

      <div className="flex items-center gap-2">
        <label className="text-sm text-[#71717A]" htmlFor="st">Mostrar</label>
        <select id="st" className="field-input w-auto py-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todas</option><option value="EM_CONFERENCIA">Em conferência</option><option value="RASCUNHO">Rascunhos</option><option value="EFETIVADA">Com entrada feita</option><option value="CANCELADA">Canceladas</option>
        </select>
      </div>
      {!lista ? <p className="text-sm text-[#71717A]">Carregando…</p> : lista.length === 0 ? <Vazio>Nenhuma nota ainda.</Vazio> : (
        <ul className="space-y-2">
          {lista.map((n) => (
            <li key={n.id}>
              <Link href={`/estoque/notas/${n.id}`} className="card flex items-center justify-between gap-3 py-3 hover:border-[#722F37]">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{n.fornecedor ?? "Fornecedor não informado"}{n.numero ? ` · NF ${n.numero}` : ""}</span>
                  <span className="block text-xs text-[#71717A]">{n.emissao ? `emitida ${dataBR(n.emissao)} · ` : ""}enviada {horaBR(n.criadaEm)} · {n.linhas} item(ns) · {n.kind === "MANUAL" ? "digitada" : n.kind}</span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  <Selo cor={STATUS[n.status]?.[1] ?? ""}>{STATUS[n.status]?.[0] ?? n.status}</Selo>
                  {n.duplicada && <Selo cor="bg-orange-100 text-orange-800">Possível duplicada</Selo>}
                  {n.divergencia && <Selo cor="bg-violet-100 text-violet-800">Com divergência</Selo>}
                </span>
              </Link>
              {n.status !== "EFETIVADA" && <div className="px-1 pt-1 text-right"><BotaoExcluir tipo="EXCLUIR_NOTA" id={n.id} nome={`nota ${n.numero ?? ""} ${n.fornecedor ?? ""}`.trim()} aoConcluir={() => void carregar()} /></div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
