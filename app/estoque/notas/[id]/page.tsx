"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { BuscaItem } from "@/components/estoque/BuscaItem";
import { api, dataBR, qtd, reais } from "@/components/estoque/util";
import { Aviso, Erro, Selo, Titulo } from "@/components/estoque/ui";
import { useNivel } from "@/components/estoque/NivelContext";
import { confirmarAcao, pedirTexto, avisar } from "@/lib/dialogo";
import { BotaoExcluir } from "@/components/estoque/Solicitar";

type Lote = { code: string; expiresAt: string; quantity: string; manufacturedAt?: string | null };
type Linha = {
  id: string; position: number; description: string; supplierCode: string | null; ean: string | null; quantity: string; unit: string | null; unitPriceCents: number | null; totalCents: number | null;
  itemId: string | null; itemNome: string | null; itemUnidade: string | null; itemControlaLote: boolean; receivedQty: string | null; quantidadeSugerida: string | null; checked: boolean;
  lots: Lote[]; lowConfidence: string[]; divergenceNote: string | null; sugestoes: { id: string; name: string; unit: string; internalCode: string }[];
};
type Nota = {
  id: string; kind: string; status: string; readStatus: string; supplierName: string | null; supplierCnpj: string | null; number: string | null; series: string | null; accessKey: string | null; issuedAt: string | null;
  totalCents: number | null; note: string | null; lowConfidence: string[]; divergence: string | null; duplicateOfId: string | null; temArquivo: boolean; arquivoMime: string | null; criadaPor: string; efetivadaPor: string | null; efetivadaEm: string | null; linhas: Linha[];
};
const lotesVazios = (l: Linha): Lote[] => (l.lots.length ? l.lots : [{ code: "", expiresAt: "", quantity: l.receivedQty ?? "" }]);

/** Conferência: documento original de um lado, itens editáveis do outro. Pode salvar pela metade e voltar depois. */
export default function ConferenciaNota() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const sp = useSearchParams();
  const { gestor } = useNivel();
  const [n, setN] = useState<Nota | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [verDoc, setVerDoc] = useState(false);
  const suja = useRef(false);

  const carregar = useCallback(async () => {
    const r = await api<Nota>(`notas/${id}`);
    if (r.ok) { setN(r.data); suja.current = false; } else setErro(r.message);
  }, [id]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { const h = (e: BeforeUnloadEvent) => { if (suja.current) e.preventDefault(); }; window.addEventListener("beforeunload", h); return () => window.removeEventListener("beforeunload", h); }, []);

  if (erro && !n) return <Erro>{erro}</Erro>;
  if (!n) return <p className="text-sm text-[#71717A]">Carregando…</p>;
  const editavel = ["RASCUNHO", "EM_CONFERENCIA"].includes(n.status);
  const muda = (patch: Partial<Nota>) => { suja.current = true; setN({ ...n, ...patch }); };
  const mudaLinha = (lid: string, patch: Partial<Linha>) => { suja.current = true; setN({ ...n, linhas: n.linhas.map((l) => (l.id === lid ? { ...l, ...patch } : l)) }); };

  const corpoLinhas = () => n.linhas.map((l) => ({
    id: l.id.startsWith("novo-") ? undefined : l.id, description: l.description, itemId: l.itemId, receivedQty: l.receivedQty, checked: l.checked, lots: l.lots.filter((x) => x.code || x.expiresAt || Number(x.quantity) > 0),
    divergenceNote: l.divergenceNote, quantity: l.quantity, unit: l.unit, ean: l.ean, supplierCode: l.supplierCode,
    ...(gestor ? { unitPriceCents: l.unitPriceCents === null ? undefined : (l.unitPriceCents / 100).toFixed(2).replace(".", ","), totalCents: l.totalCents === null ? undefined : (l.totalCents / 100).toFixed(2).replace(".", ",") } : {}),
  }));

  async function salvar(silencioso = false) {
    setSalvando(true); setErro(null); setMsg(null);
    const r = await api<Nota>(`notas/${id}`, { method: "PATCH", corpo: {
      cabecalho: { supplierName: n!.supplierName, supplierCnpj: n!.supplierCnpj, number: n!.number, series: n!.series, issuedAt: n!.issuedAt, note: n!.note },
      linhas: corpoLinhas(),
    } });
    setSalvando(false);
    if (!r.ok) { setErro(r.message); return false; }
    setN(r.data); suja.current = false;
    if (!silencioso) setMsg("Rascunho salvo. Você pode continuar depois.");
    return true;
  }
  async function darEntrada() {
    if (!(await salvar(true))) return;
    if (!(await confirmarAcao("Dar entrada no estoque com os itens conferidos? O saldo aumenta agora.", { botao: "Dar entrada" }))) return;
    setSalvando(true);
    const r = await api<{ linhas: number; divergencias: string[] }>(`notas/${id}`, { corpo: { acao: "efetivar" } });
    setSalvando(false);
    if (!r.ok) { setErro(r.message); return; }
    await carregar();
    setMsg(`Entrada feita: ${r.data.linhas} item(ns).${r.data.divergencias.length ? " A divergência foi registrada para o Gestor." : ""}`);
  }
  async function cancelar() {
    const motivo = await pedirTexto(n!.status === "EFETIVADA" ? "A nota já deu entrada: cancelar devolve o estoque ao que era antes. Explique o motivo:" : "Explique por que está cancelando a nota:", { titulo: "Cancelar nota", botao: "Cancelar nota", perigo: true });
    if (!motivo) return;
    const r = await api(`notas/${id}`, { corpo: { acao: "cancelar", motivo } });
    if (!r.ok) void avisar(r.message ?? ""); else router.push("/estoque/notas");
  }
  const novaLinha = () => muda({ linhas: [...n.linhas, { id: `novo-${Date.now()}`, position: n.linhas.length + 1, description: "", supplierCode: null, ean: null, quantity: "0", unit: null, unitPriceCents: null, totalCents: null, itemId: null, itemNome: null, itemUnidade: null, itemControlaLote: false, receivedQty: null, quantidadeSugerida: null, checked: false, lots: [], lowConfidence: [], divergenceNote: null, sugestoes: [] }] });
  const falta = n.linhas.filter((l) => !l.checked).length;

  return (
    <div className="space-y-4">
      <div className="text-sm"><Link href="/estoque/notas" className="font-semibold text-[#722F37]">← Notas fiscais</Link></div>
      <Titulo acao={<Selo cor={editavel ? "bg-amber-100 text-amber-800" : n.status === "EFETIVADA" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}>{n.status === "EFETIVADA" ? "Entrada feita" : n.status === "CANCELADA" ? "Cancelada" : "Em conferência"}</Selo>}>Nota {n.number ?? "sem número"}</Titulo>

      {sp?.get("aviso") && <Aviso>{sp.get("aviso")}</Aviso>}
      {n.readStatus === "FALHOU" && n.kind !== "MANUAL" && <Aviso>Não consegui ler tudo com segurança. Confira ou preencha manualmente. O arquivo original está guardado.</Aviso>}
      {n.readStatus === "PARCIAL" && <Aviso>Não consegui ler tudo com segurança. Confira ou preencha manualmente — os campos marcados em amarelo são os que tenho dúvida.</Aviso>}
      {n.duplicateOfId && <Aviso>Esta nota parece duplicada de <Link className="underline" href={`/estoque/notas/${n.duplicateOfId}`}>outra já enviada</Link>. Confira antes de dar entrada.</Aviso>}
      {n.divergence && <p className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm text-violet-900"><b>Divergências registradas:</b><br />{n.divergence.split("\n").map((l, i) => <span key={i} className="block">• {l}</span>)}</p>}
      {n.status === "EFETIVADA" && <p className="text-sm text-[#71717A]">Entrada feita por {n.efetivadaPor} em {n.efetivadaEm ? new Date(n.efetivadaEm).toLocaleString("pt-BR") : ""}.</p>}

      {n.temArquivo && (
        <section className="card space-y-2">
          <button className="text-sm font-semibold text-[#722F37]" onClick={() => setVerDoc((v) => !v)}>{verDoc ? "Esconder documento original" : "Ver documento original"}</button>
          {verDoc && (n.arquivoMime?.startsWith("image/") ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={`/api/estoque/notas/${n.id}/arquivo`} alt="Nota original" className="max-h-[70vh] w-full rounded-lg border object-contain" /> : <iframe src={`/api/estoque/notas/${n.id}/arquivo`} title="Nota original" className="h-[70vh] w-full rounded-lg border" />)}
        </section>
      )}

      <section className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {([["supplierName", "Fornecedor"], ["supplierCnpj", "CNPJ"], ["number", "Número da nota"], ["series", "Série"]] as const).map(([k, rot]) => (
          <label key={k} className="block"><span className="field-label">{rot}</span>
            <input className={`field-input ${n.lowConfidence.includes(k === "number" ? "number" : k) ? "border-amber-400 bg-amber-50" : ""}`} disabled={!editavel} value={n[k] ?? ""} onChange={(e) => muda({ [k]: e.target.value } as Partial<Nota>)} />
          </label>
        ))}
        <label className="block"><span className="field-label">Data de emissão</span><input type="date" className={`field-input ${n.lowConfidence.includes("issuedAt") ? "border-amber-400 bg-amber-50" : ""}`} disabled={!editavel} value={n.issuedAt ?? ""} onChange={(e) => muda({ issuedAt: e.target.value || null })} /></label>
        {gestor && <p className="self-end text-sm"><span className="field-label">Total da nota: </span><b>{reais(n.totalCents)}</b></p>}
        <label className="block sm:col-span-2"><span className="field-label">Observação</span><input className="field-input" disabled={!editavel} value={n.note ?? ""} onChange={(e) => muda({ note: e.target.value })} /></label>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between"><h2 className="text-base font-semibold">Itens da nota ({n.linhas.length})</h2>{editavel && <span className="text-xs text-[#71717A]">{falta === 0 ? "Tudo conferido" : `${falta} para conferir`}</span>}</div>
        {n.linhas.map((l) => {
          const unidadeItem = l.itemUnidade;
          const dif = l.quantidadeSugerida !== null && l.receivedQty !== null && l.receivedQty !== "" && Number(l.quantidadeSugerida) !== Number(l.receivedQty);
          const duvida = l.lowConfidence.length > 0;
          const lotes = lotesVazios(l);
          return (
            <article key={l.id} className={`card space-y-3 ${duvida ? "border-amber-300 bg-amber-50/40" : ""} ${l.checked ? "border-green-300" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {editavel && l.id.startsWith("novo-") ? <input className="field-input" placeholder="Descrição do produto" value={l.description} onChange={(e) => mudaLinha(l.id, { description: e.target.value })} /> : <p className="text-sm font-semibold">{l.description}</p>}
                  <p className="text-xs text-[#71717A]">Na nota: {qtd(l.quantity)} {l.unit ?? ""}{l.supplierCode ? ` · cód. ${l.supplierCode}` : ""}{l.ean ? ` · EAN ${l.ean}` : ""}{gestor && l.totalCents !== null ? ` · ${reais(l.totalCents)}` : ""}{duvida ? " · leitura com dúvida" : ""}</p>
                </div>
                {editavel && <button className="rounded p-1 text-[#71717A] hover:text-red-700" aria-label="Tirar linha" onClick={() => muda({ linhas: n.linhas.filter((x) => x.id !== l.id) })}><Trash2 className="h-4 w-4" /></button>}
              </div>

              <div className="space-y-1">
                <span className="field-label">Item do estoque</span>
                {l.itemId ? (
                  <p className="flex items-center justify-between gap-2 text-sm"><span><b>{l.itemNome}</b> <span className="text-xs text-[#71717A]">({unidadeItem?.toLowerCase()})</span></span>{editavel && <button className="text-xs font-semibold text-[#722F37] underline" onClick={() => mudaLinha(l.id, { itemId: null, itemNome: null, itemUnidade: null, checked: false })}>trocar</button>}</p>
                ) : editavel ? (
                  <>
                    {l.sugestoes.length > 0 && <div className="flex flex-wrap gap-1.5">{l.sugestoes.map((s) => <button key={s.id} className="rounded-full border border-[#722F37] px-2.5 py-1 text-xs font-medium text-[#722F37] hover:bg-[#F7EEEF]" onClick={() => mudaLinha(l.id, { itemId: s.id, itemNome: s.name, itemUnidade: s.unit })}>{s.name}</button>)}</div>}
                    <BuscaItem placeholder="Buscar o item no estoque" onEscolher={(i) => mudaLinha(l.id, { itemId: i.id, itemNome: i.name, itemUnidade: i.unit, itemControlaLote: i.trackLots })} />
                    <p className="text-xs text-[#71717A]">Não achou? <Link href="/estoque/itens/novo" className="font-semibold text-[#722F37] underline" target="_blank">Cadastrar item novo</Link> (o sistema nunca cria item sozinho).</p>
                  </>
                ) : <p className="text-sm text-[#71717A]">Sem item ligado.</p>}
              </div>

              {l.itemId && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block"><span className="field-label">Quantidade que chegou ({unidadeItem?.toLowerCase()})</span>
                    <input className="field-input" inputMode="decimal" disabled={!editavel} value={l.receivedQty ?? ""} placeholder={l.quantidadeSugerida ? `nota: ${qtd(l.quantidadeSugerida)}` : ""} onChange={(e) => mudaLinha(l.id, { receivedQty: e.target.value, checked: false })} />
                    {editavel && l.quantidadeSugerida && l.receivedQty !== l.quantidadeSugerida && <button className="mt-1 text-xs font-semibold text-[#722F37] underline" onClick={() => mudaLinha(l.id, { receivedQty: l.quantidadeSugerida })}>usar {qtd(l.quantidadeSugerida)} (o que a nota diz)</button>}
                  </label>
                  {(dif || l.divergenceNote) && (
                    <label className="block"><span className="field-label">{dif ? "Motivo da diferença (obrigatório)" : "Observação da conferência"}</span>
                      <input className="field-input" disabled={!editavel} value={l.divergenceNote ?? ""} placeholder="ex.: 2 caixas vieram amassadas" onChange={(e) => mudaLinha(l.id, { divergenceNote: e.target.value })} /></label>
                  )}
                </div>
              )}

              {l.itemId && (l.itemControlaLote || l.lots.length > 0) && (
                <div className="space-y-2">
                  <span className="field-label">Lotes e validade {l.itemControlaLote && "(este item controla lote)"}</span>
                  {lotes.map((lt, i) => (
                    <div key={i} className="grid grid-cols-[1fr_1fr_90px_auto] items-end gap-2">
                      <input className="field-input" placeholder="Lote" disabled={!editavel} value={lt.code} onChange={(e) => mudaLinha(l.id, { lots: lotes.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)) })} />
                      <input type="date" className="field-input" disabled={!editavel} value={lt.expiresAt} onChange={(e) => mudaLinha(l.id, { lots: lotes.map((x, j) => (j === i ? { ...x, expiresAt: e.target.value } : x)) })} />
                      <input className="field-input" inputMode="decimal" placeholder="Qtd" disabled={!editavel} value={lt.quantity} onChange={(e) => mudaLinha(l.id, { lots: lotes.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)) })} />
                      {editavel && lotes.length > 1 && <button className="rounded p-2 text-[#71717A] hover:text-red-700" aria-label="Tirar lote" onClick={() => mudaLinha(l.id, { lots: lotes.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></button>}
                    </div>
                  ))}
                  {editavel && <button className="inline-flex items-center gap-1 text-xs font-semibold text-[#722F37]" onClick={() => mudaLinha(l.id, { lots: [...lotes, { code: "", expiresAt: "", quantity: "" }] })}><Plus className="h-3.5 w-3.5" />Outro lote</button>}
                </div>
              )}

              {editavel && l.itemId && (
                <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={l.checked} onChange={(e) => mudaLinha(l.id, { checked: e.target.checked })} /> Conferi este item</label>
              )}
            </article>
          );
        })}
        {editavel && <button className="btn-secondary inline-flex items-center gap-2 text-sm" onClick={novaLinha}><Plus className="h-4 w-4" />Adicionar item que não veio lido</button>}
      </section>

      <Erro>{erro}</Erro>
      {msg && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{msg}</p>}
      <div className="sticky bottom-0 -mx-3 flex flex-wrap gap-2 border-t border-[#E4E4E7] bg-[#F8F9FB]/95 px-3 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
        {editavel && <>
          <button className="btn-secondary" disabled={salvando} onClick={() => void salvar()}>Salvar rascunho</button>
          <button className="btn-primary flex-1" disabled={salvando || n.linhas.length === 0} onClick={() => void darEntrada()}>Dar entrada no estoque</button>
        </>}
        {n.status !== "CANCELADA" && (editavel || gestor) && <button className="btn-secondary text-red-700" onClick={() => void cancelar()}>Cancelar nota</button>}
        {n.status !== "EFETIVADA" && <span className="flex items-center px-2"><BotaoExcluir tipo="EXCLUIR_NOTA" id={id} nome={`nota ${n.number ?? ""} ${n.supplierName ?? ""}`.trim()} aoConcluir={() => router.push("/estoque/notas")} /></span>}
      </div>
    </div>
  );
}
