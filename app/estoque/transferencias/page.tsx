"use client";

import { useCallback, useEffect, useState } from "react";
import { BuscaItem } from "@/components/estoque/BuscaItem";
import { api, horaBR, qtd } from "@/components/estoque/util";
import { Aviso, Selo, Titulo, Vazio } from "@/components/estoque/ui";
import { useNivel } from "@/components/estoque/NivelContext";
import { avisar, confirmarAcao, pedirTexto } from "@/lib/dialogo";
import { BotaoExcluir } from "@/components/estoque/Solicitar";

type Linha = { id: string; itemId: string; nome: string; unidade: string; pedido: string; enviado: string | null; recebido: string | null };
type Trf = { id: string; numero: number; status: string; statusRotulo: string; origem: string; destino: string; observacao: string | null; pediu: string; pedidoEm: string; enviadoPor: string | null; enviouEm: string | null; recebidoPor: string | null; recebeuEm: string | null; divergencia: boolean; nota: string | null; linhas: Linha[] };
const COR: Record<string, string> = { SOLICITADA: "bg-amber-100 text-amber-800", EM_TRANSITO: "bg-sky-100 text-sky-800", RECEBIDA: "bg-green-100 text-green-800", RECUSADA: "bg-red-100 text-red-800", CANCELADA: "bg-zinc-100 text-zinc-700" };

/**
 * Transferência entre locais: o operador pede, o Gestor aprova e envia (sai da origem), quem recebe confere (entra no destino).
 * Enquanto está “a caminho” a quantidade não está em nenhum local; o que não chegar volta pra origem e fica marcado como diferença.
 */
export default function Transferencias() {
  const { gestor } = useNivel();
  const [lista, setLista] = useState<Trf[] | null>(null);
  const [status, setStatus] = useState("");
  const [locais, setLocais] = useState<{ id: string; name: string }[]>([]);
  const [novo, setNovo] = useState(false);
  const [de, setDe] = useState("");
  const [para, setPara] = useState("");
  const [obs, setObs] = useState("");
  const [itens, setItens] = useState<{ itemId: string; nome: string; unidade: string; quantidade: string }[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({}); // quantidade enviada/recebida digitada, por linha
  const [notas, setNotas] = useState<Record<string, string>>({});

  const carregar = useCallback(async () => { const r = await api<{ transferencias: Trf[] }>(`transferencias${status ? `?status=${status}` : ""}`); if (r.ok) setLista(r.data.transferencias); }, [status]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { void api<{ locais: { id: string; name: string }[] }>("locais").then((r) => { if (r.ok) { setLocais(r.data.locais); setDe(r.data.locais[0]?.id ?? ""); setPara(r.data.locais[1]?.id ?? ""); } }); }, []);

  async function pedir() {
    const r = await api("transferencias", { corpo: { fromLocationId: de, toLocationId: para, note: obs || null, linhas: itens.map((i) => ({ itemId: i.itemId, quantity: i.quantidade })) } });
    if (!r.ok) { setMsg({ ok: false, t: r.message ?? "" }); return; }
    setMsg({ ok: true, t: "Pedido de transferência enviado. O Gestor vai aprovar." }); setNovo(false); setItens([]); setObs(""); await carregar();
  }
  async function acao(t: Trf, corpo: Record<string, unknown>, ok: string) {
    const r = await api<{ divergencia?: boolean }>(`transferencias/${t.id}`, { corpo });
    if (!r.ok) { void avisar(r.message ?? "", "Não foi possível"); return; }
    setMsg({ ok: true, t: r.data?.divergencia ? "Recebimento registrado com diferença. O que faltou voltou para a origem." : ok }); await carregar();
  }
  const valor = (l: Linha, padrao: string) => vals[l.id] ?? padrao;
  async function enviar(t: Trf) {
    const ajustes = t.linhas.filter((l) => vals[l.id] !== undefined && vals[l.id] !== l.pedido).map((l) => ({ lineId: l.id, quantity: vals[l.id] }));
    if (!(await confirmarAcao(`Aprovar e enviar? A quantidade sai de ${t.origem} agora e só entra em ${t.destino} quando for recebida.`, { botao: "Aprovar e enviar" }))) return;
    await acao(t, { acao: "enviar", ajustes: ajustes.length ? ajustes : undefined }, "Transferência enviada. Agora está a caminho.");
  }
  async function receber(t: Trf) {
    await acao(t, { acao: "receber", recebidos: t.linhas.filter((l) => l.enviado && Number(l.enviado) > 0).map((l) => ({ lineId: l.id, quantity: valor(l, l.enviado ?? "0") })), note: notas[t.id] || null }, "Recebimento registrado.");
  }
  async function recusar(t: Trf) {
    const motivo = await pedirTexto("Por que está recusando?", { titulo: "Recusar transferência", botao: "Recusar", perigo: true });
    if (motivo) await acao(t, { acao: "recusar", motivo }, "Transferência recusada.");
  }

  return (
    <div className="space-y-4">
      <Titulo acao={<button className="btn-primary px-4 py-2 text-sm" onClick={() => setNovo((v) => !v)}>{novo ? "Fechar" : "+ Nova transferência"}</button>}>Transferências</Titulo>
      {msg && <p className={`card text-sm font-semibold ${msg.ok ? "border-green-300 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>{msg.t}</p>}
      {novo && (
        <div className="card space-y-3">
          {locais.length < 2 ? <Aviso>Para transferir é preciso ter pelo menos dois locais. Cadastre outro em <b>Ajustes</b>.</Aviso> : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <label className="block"><span className="field-label">Sai de</span><select className="field-input" value={de} onChange={(e) => setDe(e.target.value)}>{locais.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
                <label className="block"><span className="field-label">Vai para</span><select className="field-input" value={para} onChange={(e) => setPara(e.target.value)}>{locais.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
              </div>
              <BuscaItem compacta placeholder="Buscar item para transferir" onEscolher={(i) => setItens((l) => (l.some((x) => x.itemId === i.id) ? l : [...l, { itemId: i.id, nome: i.name, unidade: i.unit, quantidade: "" }]))} />
              {itens.map((i) => (
                <div key={i.itemId} className="flex items-center gap-2">
                  <span className="flex-1 truncate text-sm font-semibold">{i.nome}</span>
                  <input className="field-input w-28" inputMode="decimal" placeholder={`Quantos ${i.unidade.toLowerCase()}`} value={i.quantidade} onChange={(e) => setItens((l) => l.map((x) => (x.itemId === i.itemId ? { ...x, quantidade: e.target.value } : x)))} />
                  <button className="text-xs font-semibold text-red-700" onClick={() => setItens((l) => l.filter((x) => x.itemId !== i.itemId))}>Tirar</button>
                </div>
              ))}
              <input className="field-input" placeholder="Observação (opcional)" value={obs} onChange={(e) => setObs(e.target.value)} />
              <button className="btn-primary" disabled={!itens.length || itens.some((i) => !i.quantidade.trim()) || !de || !para} onClick={() => void pedir()}>Pedir transferência</button>
            </>
          )}
        </div>
      )}
      <select className="field-input w-auto py-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação"><option value="">Todas</option><option value="SOLICITADA">Aguardando aprovação</option><option value="EM_TRANSITO">A caminho</option><option value="RECEBIDA">Recebidas</option><option value="RECUSADA">Recusadas</option><option value="CANCELADA">Canceladas</option></select>
      {!lista ? <p className="text-sm text-[#71717A]">Carregando…</p> : lista.length === 0 ? <Vazio>Nenhuma transferência.</Vazio> : (
        <ul className="space-y-2">
          {lista.map((t) => {
            const falta = t.status === "EM_TRANSITO" && t.linhas.some((l) => l.enviado && Number(valor(l, l.enviado)) < Number(l.enviado));
            return (
              <li key={t.id} className="card space-y-2 py-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-semibold">#{t.numero} · {t.origem} → {t.destino}<span className="block text-xs font-normal text-[#71717A]">Pedida por {t.pediu} em {horaBR(t.pedidoEm)}{t.enviadoPor && t.enviouEm ? ` · enviada por ${t.enviadoPor} em ${horaBR(t.enviouEm)}` : ""}{t.recebidoPor && t.recebeuEm ? ` · recebida por ${t.recebidoPor} em ${horaBR(t.recebeuEm)}` : ""}</span></p>
                  <Selo cor={COR[t.status] ?? ""}>{t.statusRotulo}</Selo>
                </div>
                {t.observacao && <p className="text-xs text-[#71717A]">Obs.: {t.observacao}</p>}
                <ul className="space-y-1.5">
                  {t.linhas.map((l) => (
                    <li key={l.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 flex-1 truncate">{l.nome}</span>
                      {t.status === "SOLICITADA" && gestor ? (
                        <span className="flex items-center gap-1"><span className="text-xs text-[#71717A]">pedido {qtd(l.pedido, l.unidade)} · enviar</span><input className="field-input w-24 py-1 text-sm" inputMode="decimal" value={valor(l, l.pedido)} onChange={(e) => setVals({ ...vals, [l.id]: e.target.value })} aria-label={`Quantidade a enviar de ${l.nome}`} /></span>
                      ) : t.status === "EM_TRANSITO" && l.enviado && Number(l.enviado) > 0 ? (
                        <span className="flex items-center gap-1"><span className="text-xs text-[#71717A]">enviado {qtd(l.enviado, l.unidade)} · chegou</span><input className="field-input w-24 py-1 text-sm" inputMode="decimal" value={valor(l, l.enviado)} onChange={(e) => setVals({ ...vals, [l.id]: e.target.value })} aria-label={`Quantidade que chegou de ${l.nome}`} /></span>
                      ) : (
                        <span className="text-xs text-[#71717A]">pedido {qtd(l.pedido, l.unidade)}{l.enviado !== null ? ` · enviado ${qtd(l.enviado, l.unidade)}` : ""}{l.recebido !== null ? ` · chegou ${qtd(l.recebido, l.unidade)}` : ""}</span>
                      )}
                    </li>
                  ))}
                </ul>
                {t.status === "EM_TRANSITO" && falta && <input className="field-input" placeholder="O que aconteceu com o que não chegou? (obrigatório)" value={notas[t.id] ?? ""} onChange={(e) => setNotas({ ...notas, [t.id]: e.target.value })} />}
                {t.divergencia && <Aviso>Chegou com diferença: o que faltou voltou para {t.origem}. {t.nota ? `Explicação: ${t.nota}` : ""}</Aviso>}
                {t.status === "RECUSADA" && t.nota && <p className="text-xs text-red-800">Motivo: {t.nota}</p>}
                <div className="flex flex-wrap gap-2">
                  {t.status === "SOLICITADA" && gestor && <><button className="btn-primary px-3 py-1.5 text-xs" onClick={() => void enviar(t)}>Aprovar e enviar</button><button className="btn-secondary px-3 py-1.5 text-xs" onClick={() => void recusar(t)}>Recusar</button></>}
                  {t.status === "SOLICITADA" && <button className="btn-secondary px-3 py-1.5 text-xs" onClick={async () => { if (await confirmarAcao("Cancelar esse pedido de transferência?", { perigo: true, botao: "Cancelar pedido" })) await acao(t, { acao: "cancelar" }, "Pedido cancelado."); }}>Cancelar pedido</button>}
                  {t.status === "EM_TRANSITO" && <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => void receber(t)}>Confirmar recebimento</button>}
                  {["SOLICITADA", "RECUSADA", "CANCELADA"].includes(t.status) && <BotaoExcluir tipo="EXCLUIR_TRANSFERENCIA" id={t.id} nome={`Transferência #${t.numero}`} aoConcluir={() => void carregar()} className="px-1 text-xs font-semibold text-red-700 underline" />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
