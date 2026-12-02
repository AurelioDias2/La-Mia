"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatBRL } from "@/lib/money";

type Motoboy = { id: string; fullName: string; nickname: string | null; modality: "FIXO" | "EXTRA"; active: boolean };
type Shift = {
  id: string;
  status: "ABERTO" | "PENDENTE" | "FECHADO";
  closedAt: string | null;
  closingPendencies: string[];
  openedAt: string;
  openingCashCents: number;
  openingEvidenceId: string;
  openingNotes: string | null;
  motoboys: { addedLate: boolean; motoboy: Motoboy }[];
} | null;


export default function DeliveryPainel() {
  const [shift, setShift] = useState<Shift | undefined>(undefined);
  const [todos, setTodos] = useState<Motoboy[]>([]);
  const [novoId, setNovoId] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nivel, setNivel] = useState<string | null>(null);

  async function reabrirDia() {
    if (!shift) return;
    const motivo = prompt("Reabrir esse dia? O caixa também é reaberto e o fechamento antigo continua guardado. Motivo:");
    if (!motivo) return;
    const res = await fetch("/api/delivery/expediente/reabrir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shiftId: shift.id, reason: motivo }) });
    if (!res.ok) alert((await res.json().catch(() => null))?.message ?? "Não foi possível reabrir.");
    load();
  }

  async function apagarDia() {
    if (!shift) return;
    const previa = await fetch(`/api/delivery/expediente/apagar?shiftId=${shift.id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const lista = previa
      ? `Vai apagar o dia ${previa.data.split("-").reverse().join("/")}:\n- ${previa.entregas} entrega(s)\n- ${previa.pedidosErrados} pedido(s) errado(s)\n- ${previa.movimentosCaixa} lançamento(s) de caixa\n- ${previa.fechamentosCaixa} fechamento(s) de caixa\n- ${previa.fechamentosMotoboy} fechamento(s) de motoboy\n\n`
      : "";
    const c = prompt(`ATENÇÃO: isso APAGA DE VERDADE o dia e tudo que foi lançado nele, com as fotos, pra você poder abrir o dia de novo. Use só pra limpar teste. Não dá pra desfazer.\n\n${lista}Digite APAGAR para confirmar:`);
    if (!c) return;
    const res = await fetch("/api/delivery/expediente/apagar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shiftId: shift.id, confirmacao: c }) });
    const d = await res.json().catch(() => null);
    if (!res.ok) alert(d?.message ?? "Não foi possível apagar.");
    else alert(`Dia apagado (${d.entregas} entregas, ${d.movimentosCaixa} lançamentos de caixa, ${d.fotos} fotos). Agora é só abrir o expediente de novo.`);
    load();
  }

  async function load() {
    const [s, m] = await Promise.all([
      fetch("/api/delivery/expediente").then((r) => r.json()),
      fetch("/api/delivery/motoboys").then((r) => r.json()),
    ]);
    setShift(s);
    setTodos(m);
  }
  useEffect(() => {
    load();
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level));
  }, []);

  async function adicionar() {
    if (!shift || !novoId) return;
    setBusy(true);
    setErro(null);
    const res = await fetch(`/api/delivery/expediente/${shift.id}/motoboys`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ motoboyId: novoId }),
    });
    setBusy(false);
    if (!res.ok) setErro((await res.json().catch(() => null))?.message ?? "Não foi possível adicionar.");
    else setNovoId("");
    load();
  }

  if (shift === undefined) return <p className="text-carvao-500">Carregando…</p>;

  const hoje = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", timeZone: "America/Sao_Paulo" });
  const disponiveis = todos.filter((m) => m.active && !shift?.motoboys.some((x) => x.motoboy.id === m.id));

  return (
    <div className="space-y-4">
      <p className="text-sm text-carvao-500 first-letter:uppercase">{hoje}</p>

      {!shift ? (
        <div className="card">
          <p className="font-display text-lg font-semibold text-vinho-500">Expediente de hoje não foi aberto</p>
          <p className="mb-3 text-sm text-carvao-500">Abra informando o dinheiro do caixa (com foto) e os motoboys do dia.</p>
          <Link href="/delivery/expediente/abrir" className="btn-primary block text-center">
            Abrir expediente
          </Link>
        </div>
      ) : (
        <>
          <div className="card">
            <div className="mb-2 flex items-center justify-between">
              <p className="font-display text-lg font-semibold text-vinho-500">{shift.status === "ABERTO" ? "Expediente aberto" : "Dia encerrado"}</p>
              {shift.status === "ABERTO" && <span className="pill bg-oliva-50 text-oliva-500">Em andamento</span>}
              {shift.status === "FECHADO" && <span className="pill bg-carvao-100 text-carvao-700">Enviado</span>}
              {shift.status === "PENDENTE" && <span className="pill bg-crosta-100 text-crosta-600">Enviado com pendências</span>}
            </div>
            <div className="grid grid-cols-3 gap-3 text-center">
              <div>
                <p className="font-display text-lg font-semibold text-vinho-500">
                  {new Date(shift.openedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })}
                </p>
                <p className="text-xs text-carvao-500">Abertura</p>
              </div>
              <div>
                <p className="font-display text-lg font-semibold text-vinho-500">{formatBRL(shift.openingCashCents)}</p>
                <p className="text-xs text-carvao-500">Caixa inicial</p>
              </div>
              <div>
                <p className="font-display text-lg font-semibold text-vinho-500">{shift.motoboys.length}</p>
                <p className="text-xs text-carvao-500">Motoboys</p>
              </div>
            </div>
            {nivel === "ADMIN" && (
              <div className="mt-3 flex flex-wrap gap-3 border-t border-carvao-100 pt-2 text-xs font-semibold">
                {shift.status !== "ABERTO" && <button onClick={reabrirDia} className="text-vinho-500 hover:underline">Reabrir esse dia</button>}
                <button onClick={apagarDia} className="text-vinho-500 hover:underline">Apagar esse dia (só teste)</button>
              </div>
            )}
            <a href={`/api/delivery/evidence/${shift.openingEvidenceId}`} target="_blank" rel="noreferrer" className="mt-3 inline-block text-xs font-semibold text-vinho-500 hover:underline">
              Ver foto do caixa na abertura
            </a>
          </div>

          {shift.status === "ABERTO" ? (
            <Link href="/delivery/fechamento" className="btn-primary block text-center">Fechar os motoboys e encerrar o dia</Link>
          ) : (
            <div className="card">
              <p className="text-sm text-carvao-700">
                Encerrado às {shift.closedAt ? new Date(shift.closedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : "—"}. Amanhã é só abrir o expediente de novo.
              </p>
              {shift.closingPendencies.length > 0 && <ul className="mt-1 list-disc pl-4 text-xs text-crosta-600">{shift.closingPendencies.map((p) => <li key={p}>{p}</li>)}</ul>}
            </div>
          )}

          <div className="card">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-carvao-500">Motoboys em atividade</p>
            {shift.motoboys.length === 0 && <p className="text-sm text-carvao-500">Nenhum motoboy no expediente ainda.</p>}
            <ul className="space-y-1">
              {shift.motoboys.map((x) => (
                <li key={x.motoboy.id} className="flex items-center justify-between text-sm text-carvao-900">
                  <span>{x.motoboy.nickname || x.motoboy.fullName}</span>
                  <span className="text-xs text-carvao-500">
                    {x.motoboy.modality === "EXTRA" ? "Extra" : "Fixo"}
                    {x.addedLate && " · entrou depois"}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex gap-2">
              <select className="field-input py-1.5 text-sm" value={novoId} onChange={(e) => setNovoId(e.target.value)}>
                <option value="">Acrescentar motoboy…</option>
                {disponiveis.map((m) => (
                  <option key={m.id} value={m.id}>{m.nickname || m.fullName}</option>
                ))}
              </select>
              <button disabled={busy || !novoId} onClick={adicionar} className="btn-primary shrink-0 px-3 py-1.5 text-xs">
                Adicionar
              </button>
            </div>
            {erro && <p className="mt-2 text-sm text-vinho-500">{erro}</p>}
          </div>
        </>
      )}

      <div className="card">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-carvao-500">Atalhos</p>
        <div className="grid grid-cols-2 gap-2">
          <Link href="/delivery/entregas" className="btn-secondary text-center text-sm">Entregas iFood / manuais</Link>
          <Link href="/delivery/ocorrencias" className="btn-secondary text-center text-sm">Pedido errado / retorno / taxa extra</Link>
          <Link href="/delivery/entregas?reenvio=1" className="btn-secondary text-center text-sm">Reenvio rápido (pedido não cadastrado)</Link>
          <Link href="/delivery/checklist" className="btn-secondary text-center text-sm">Checklist do dia</Link>
          <Link href="/delivery/caixa" className="btn-secondary text-center text-sm">Caixa</Link>
          <Link href="/delivery/fechamento" className="btn-secondary text-center text-sm">Fechamento e encerrar o dia</Link>
          <Link href="/delivery/relatorio" className="btn-secondary text-center text-sm">Relatório do motoboy</Link>
          <Link href="/delivery/maquininhas" className="btn-secondary text-center text-sm">Maquininhas</Link>
          <Link href="/delivery/motoboys" className="btn-secondary text-center text-sm">Motoboys</Link>
          <Link href="/delivery/bairros" className="btn-secondary text-center text-sm">Bairros e taxas</Link>
        </div>
      </div>

    </div>
  );
}
