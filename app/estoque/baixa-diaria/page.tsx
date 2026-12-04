"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Trash2 } from "lucide-react";
import { BuscaItem, type ItemBusca } from "@/components/estoque/BuscaItem";
import { api, dataBR, hojeISO, novaChave, qtd, UNIDADES } from "@/components/estoque/util";
import { Aviso, Erro, Selo, Titulo, Vazio } from "@/components/estoque/ui";
import { useNivel } from "@/components/estoque/NivelContext";
import { pedirTexto, avisar } from "@/lib/dialogo";

type Setor = { locationId: string; nome: string; status: string; itens: number; fechadoPor: string | null; fechadoEm: string | null; nota: string | null };
type Painel = { dia: string; horaLimite: string; exigido: boolean; setores: Setor[] };
type Pend = { dia: string; locationId: string; setor: string; atrasada: boolean };
type Dia = { jaFeita: boolean; registrados: { itemId: string; nome: string; unidade: string; total: string; porOrigem: Record<string, string>; daBaixaDiaria: boolean }[] };
type Linha = { item: ItemBusca; quantity: string };
const ST: Record<string, [string, string]> = {
  CONCLUIDA: ["Concluída", "bg-green-100 text-green-800"], SEM_MOVIMENTACAO: ["Sem consumo", "bg-sky-100 text-sky-800"], EM_PREENCHIMENTO: ["Em preenchimento", "bg-amber-100 text-amber-800"],
  CORRIGIDA: ["Corrigida", "bg-violet-100 text-violet-800"], AGUARDANDO_CONFERENCIA: ["Aguardando conferência", "bg-amber-100 text-amber-800"], PENDENTE: ["Pendente", "bg-zinc-100 text-zinc-700"], ATRASADA: ["Atrasada", "bg-red-100 text-red-800"], NAO_EXIGIDA: ["Não exigida hoje", "bg-zinc-100 text-zinc-600"],
};

/** Baixa diária por setor: fechar o consumo do dia, ou marcar “sem consumo”. O rascunho fica salvo e continua em outro aparelho. */
export default function BaixaDiaria() {
  const sp = useSearchParams();
  const { gestor } = useNivel();
  const [dia, setDia] = useState(sp?.get("dia") ?? hojeISO());
  const [local, setLocal] = useState(sp?.get("local") ?? "");
  const [painel, setPainel] = useState<Painel | null>(null);
  const [pend, setPend] = useState<Pend[]>([]);
  const [baixa, setBaixa] = useState<Dia | null>(null);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [chave, setChave] = useState(novaChave());
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [rascunhoEm, setRascunhoEm] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const carregado = useRef(false);

  const carregar = useCallback(async () => {
    const [p, b] = await Promise.all([api<{ painel: Painel; pendencias: Pend[] }>(`baixa-diaria/painel?dia=${dia}`), local ? api<Dia>(`baixa-diaria?dia=${dia}&local=${local}`) : Promise.resolve(null)]);
    if (p.ok) { setPainel(p.data.painel); setPend(p.data.pendencias); if (!local && p.data.painel.setores[0]) setLocal(p.data.painel.setores[0].locationId); }
    if (b?.ok) setBaixa(b.data);
  }, [dia, local]);
  useEffect(() => { void carregar(); }, [carregar]);

  const escopo = `${dia}|${local}`;
  // Restaura o rascunho ao abrir/trocar dia ou setor
  useEffect(() => {
    carregado.current = false; setLinhas([]);
    if (!local) return;
    void api<{ rascunho: { payload: { linhas: Linha[] }; atualizadoEm: string } | null }>(`baixa-diaria/rascunho?scope=${encodeURIComponent(escopo)}`).then((r) => {
      if (r.ok && r.data.rascunho) { setLinhas(r.data.rascunho.payload.linhas ?? []); setRascunhoEm(r.data.rascunho.atualizadoEm); }
      else setRascunhoEm(null);
      carregado.current = true;
    });
  }, [escopo, local]);
  // Salva o rascunho sozinho (depois de 1,2 s sem mexer)
  useEffect(() => {
    if (!carregado.current || !local) return;
    const t = setTimeout(() => { void api("baixa-diaria/rascunho", { method: "PUT", corpo: { kind: "BAIXA_DIARIA", scope: escopo, payload: { linhas } } }); }, 1200);
    return () => clearTimeout(t);
  }, [linhas, escopo, local]);

  const setor = painel?.setores.find((s) => s.locationId === local);
  const fechada = !!setor && ["CONCLUIDA", "SEM_MOVIMENTACAO", "CORRIGIDA", "AGUARDANDO_CONFERENCIA"].includes(setor.status);

  async function confirmar() {
    setEnviando(true); setErro(null); setOk(null);
    const r = await api("baixa-diaria", { corpo: { chave, dia, locationId: local, linhas: linhas.map((l) => ({ itemId: l.item.id, quantity: l.quantity })) } });
    setEnviando(false);
    if (!r.ok) return setErro(r.message);
    setLinhas([]); setChave(novaChave()); setOk("Baixa diária concluída."); void carregar();
  }
  async function semConsumo() {
    const nota = await pedirTexto("Confirma que esse setor não teve consumo nesse dia? Se quiser, escreva uma observação (pode deixar em branco):", { titulo: "Sem consumo", botao: "Confirmar", opcional: true });
    if (nota === null) return;
    const r = await api("baixa-diaria/sem-consumo", { corpo: { dia, locationId: local, nota: nota || null } });
    if (!r.ok) setErro(r.message); else { setOk("Dia fechado como sem consumo."); void carregar(); }
  }
  async function reabrir() {
    const m = await pedirTexto(`Reabrir a baixa de ${setor?.nome} em ${dataBR(dia)}? As baixas do setor são estornadas (o original fica no histórico). Explique o motivo:`, { titulo: "Reabrir baixa diária", botao: "Reabrir", perigo: true });
    if (!m) return;
    const r = await api("baixa-diaria", { method: "DELETE", corpo: { dia, locationId: local, motivo: m } });
    if (!r.ok) void avisar(r.message ?? "", "Não foi possível reabrir"); else { setOk("Reaberta: faça a baixa de novo."); void carregar(); }
  }
  const add = (i: ItemBusca) => setLinhas((l) => (l.some((x) => x.item.id === i.id) ? l : [...l, { item: i, quantity: "" }]));
  const pronto = linhas.length > 0 && linhas.every((l) => l.quantity.trim());

  return (
    <div className="space-y-4">
      <Titulo>Baixa diária</Titulo>
      {pend.length > 0 && (
        <Aviso>Pendentes: {pend.slice(0, 6).map((p) => (
          <button key={p.dia + p.locationId} className="mr-2 underline" onClick={() => { setDia(p.dia); setLocal(p.locationId); }}>{p.setor} {dataBR(p.dia)}{p.atrasada ? " (atrasada)" : ""}</button>
        ))}</Aviso>
      )}
      <section className="card space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="field-label">Dia</span><input type="date" className="field-input" max={hojeISO()} value={dia} onChange={(e) => setDia(e.target.value)} /></label>
          <label className="block"><span className="field-label">Setor</span><select className="field-input" value={local} onChange={(e) => setLocal(e.target.value)}>{painel?.setores.map((s) => <option key={s.locationId} value={s.locationId}>{s.nome}</option>)}</select></label>
        </div>
        {painel && <ul className="flex flex-wrap gap-2">{painel.setores.map((s) => <li key={s.locationId}><button onClick={() => setLocal(s.locationId)} className={`rounded-lg border px-3 py-1.5 text-left text-xs ${s.locationId === local ? "border-[#722F37]" : "border-[#E4E4E7]"}`}><b className="block">{s.nome}</b><Selo cor={ST[s.status]?.[1] ?? ""}>{ST[s.status]?.[0] ?? s.status}</Selo></button></li>)}</ul>}
        {painel && <p className="text-xs text-[#71717A]">Horário-limite do fechamento: {painel.horaLimite}.{setor?.fechadoPor ? ` Fechada por ${setor.fechadoPor}.` : ""}{setor?.nota && !setor.nota.startsWith("REABERTO") ? ` ${setor.nota}` : ""}</p>}
      </section>

      {baixa && (
        <section className="card space-y-1 text-sm">
          <p className="field-label">Já registrado em {dataBR(dia)} neste setor (não precisa baixar de novo)</p>
          {baixa.registrados.length === 0 && <p className="text-[#71717A]">Nenhuma saída registrada.</p>}
          {baixa.registrados.map((r) => <p key={r.itemId} className="flex justify-between gap-3"><span>{r.nome} <span className="text-xs text-[#71717A]">({Object.keys(r.porOrigem).map((o) => (o === "PRODUCAO" ? "produção" : o === "BAIXA_DIARIA" ? "baixa diária" : o.replace(/_/g, " ").toLowerCase())).join(", ")})</span></span><b>{qtd(r.total, r.unidade)}</b></p>)}
        </section>
      )}

      {fechada ? (
        <section className="card space-y-2">
          <p className="text-sm">Este setor já está fechado nesse dia ({ST[setor!.status]?.[0].toLowerCase()}).</p>
          {gestor ? <button className="btn-secondary text-sm" onClick={() => void reabrir()}>Reabrir esse dia</button> : <p className="text-xs text-amber-800">Só o Gestor ou a Administração reabre.</p>}
        </section>
      ) : (
        <section className="card space-y-3">
          <h2 className="text-base font-semibold">O que foi consumido</h2>
          <BuscaItem placeholder="Adicionar item consumido" onEscolher={add} />
          {linhas.length === 0 && <Vazio>Nenhum item na lista. Adicione, ou marque “sem consumo”.</Vazio>}
          <ul className="space-y-2">
            {linhas.map((l) => (
              <li key={l.item.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{l.item.name} <span className="text-xs text-[#71717A]">(disp. {qtd(l.item.disponivel, l.item.unit)})</span></span>
                <input className="field-input w-28" inputMode="decimal" placeholder={UNIDADES[l.item.unit]} aria-label={`Quantidade de ${l.item.name}`} value={l.quantity} onChange={(e) => setLinhas((x) => x.map((y) => (y.item.id === l.item.id ? { ...y, quantity: e.target.value } : y)))} />
                <button aria-label="Tirar" className="rounded p-2 text-[#71717A] hover:text-red-700" onClick={() => setLinhas((x) => x.filter((y) => y.item.id !== l.item.id))}><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
          {rascunhoEm && linhas.length > 0 && <p className="text-xs text-[#71717A]">Rascunho salvo automaticamente — você pode sair e continuar depois, até em outro aparelho.</p>}
          <Erro>{erro}</Erro>
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" disabled={!pronto || enviando} onClick={() => void confirmar()}>Concluir baixa do dia</button>
            <button className="btn-secondary" disabled={enviando || linhas.length > 0} onClick={() => void semConsumo()}>Sem consumo hoje</button>
          </div>
        </section>
      )}
      {ok && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{ok}</p>}
      {fechada && <Erro>{erro}</Erro>}
    </div>
  );
}
