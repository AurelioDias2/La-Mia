"use client";

import { pedirTexto, confirmarAcao, avisar } from "@/lib/dialogo";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PedidoForm } from "@/components/PedidoForm";
import { PedidoRapido } from "@/components/PedidoRapido";
import { ReenvioRapidoForm } from "@/components/ReenvioRapidoForm";
import { rotuloMotivo } from "@/lib/comanda-campos";
import { formatBRL } from "@/lib/money";
import { pedirCorrecao, pedirAlteracaoTaxa, pedirTrocaMotoboy } from "@/lib/pedir-correcao";

type Motoboy = { id: string; fullName: string; nickname: string | null };
type Rota = { id: string; motoboyId: string; departedAt: string; returnedAt: string | null };
type Pedido = {
  id: string; motoboyId: string; routeId: string | null; source: "IFOOD" | "MANUAL"; orderNumber: string | null; customerName: string | null;
  neighborhoodRaw: string | null; ifoodFeeCents: number | null; internalFeeCents: number | null; feeProvisional: boolean; evidenceId: string;
  reviewStatus: "OK" | "PENDENTE" | "APROVADO"; reviewReasons: string[]; status: "ATIVO" | "CANCELADO"; cancelReason: string | null; alreadyInOwnSite: boolean;
};
type Dia = { shiftId: string; motoboys: Motoboy[]; rotas: Rota[]; pedidos: Pedido[]; resumo: { ifood: number; manuais: number; pendentes: number; totalInternoCents: number } } | null;

const nome = (m: Motoboy) => m.nickname || m.fullName;
const hora = (d: string) => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

export default function EntregasPage() {
  const [dia, setDia] = useState<Dia | undefined>(undefined);
  const [todos, setTodos] = useState<Motoboy[]>([]);
  const [nivel, setNivel] = useState<string | null>(null);
  const [escolhido, setEscolhido] = useState("");
  const [form, setForm] = useState<null | { motoboy: { id: string; nome: string }; routeId: string | null; source: "IFOOD" | "MANUAL" }>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [reenvio, setReenvio] = useState<null | { pedido: { id: string; numero: string | null; cliente: string | null; motoboyNome: string } | null }>(null);

  async function load() {
    const [d, m] = await Promise.all([fetch("/api/delivery/entregas").then((r) => r.json()), fetch("/api/delivery/motoboys").then((r) => r.json())]);
    setDia(d);
    setTodos((m as (Motoboy & { active: boolean })[]).filter((x) => x.active));
  }
  useEffect(() => {
    // Atalho do painel: /delivery/entregas?reenvio=1 abre o reenvio sem pedido original.
    if (new URLSearchParams(window.location.search).get("reenvio")) setReenvio({ pedido: null });
    load();
    fetch("/api/delivery/me").then((r) => r.json()).then((d) => setNivel(d.level));
  }, []);

  async function chamar(url: string, body?: unknown) {
    setErro(null);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) { setErro((await res.json().catch(() => null))?.message ?? "Não foi possível concluir."); return null; }
    return res.json();
  }

  // Rota automática: usa a rota em aberto do motoboy (dados frescos do servidor) ou cria uma.
  async function obterRota(motoboyId: string): Promise<string | null> {
    const fresco = await fetch("/api/delivery/entregas").then((r) => r.json()).catch(() => null);
    const aberta = (fresco?.rotas as Rota[] | undefined)?.filter((r) => r.motoboyId === motoboyId && !r.returnedAt).pop();
    if (aberta) return aberta.id;
    const nova = await chamar("/api/delivery/rotas", { motoboyId });
    return nova?.id ?? null;
  }

  async function novoMotoboy(nomeNovo: string): Promise<Motoboy | null> {
    const r = await chamar("/api/delivery/motoboys", { fullName: nomeNovo });
    if (!r) return null;
    await load();
    return r as Motoboy;
  }

  async function cancelar(p: Pedido) {
    const motivo = await pedirTexto(`Cancelar o pedido ${p.orderNumber ?? ""}? Ele continua guardado. Motivo:`);
    if (motivo) { await chamar(`/api/delivery/pedidos/${p.id}/cancelar`, { reason: motivo }); load(); }
  }
  async function aprovar(p: Pedido) {
    const nota = await pedirTexto("Conferi a foto e os dados. Observação (opcional):", { opcional: true });
    if (nota === null) return;
    await chamar(`/api/delivery/pedidos/${p.id}/aprovar`, { note: nota });
    load();
  }
  async function aprovarTodas() {
    if (!(await confirmarAcao(`Aprovar todas as ${dia?.resumo.pendentes ?? ""} entregas que esperam conferência?\n\nFica registrado quem aprovou.`, { botao: "Aprovar todas" }))) return;
    const r = await chamar("/api/delivery/pedidos/aprovar-todas");
    if (r) void avisar(`${r.aprovados} entrega(s) aprovada(s).`);
    load();
  }
  async function alterarValor(p: Pedido) {
    const novo = await pedirTexto(`Valor lançado: ${p.internalFeeCents != null ? formatBRL(p.internalFeeCents) : "sem valor"}.\n\nQual é o valor certo da entrega (R$)?`);
    if (!novo) return;
    const motivo = await pedirTexto("Motivo da mudança (opcional):", { opcional: true });
    if (motivo === null) return;
    await chamar(`/api/delivery/pedidos/${p.id}/valor`, { value: novo, reason: motivo });
    load();
  }
  async function trocarMotoboy(p: Pedido) {
    const outros = todos.filter((m) => m.id !== p.motoboyId);
    if (outros.length === 0) return void avisar("Não há outro motoboy cadastrado.");
    const lista = outros.map((m, i) => `${i + 1} - ${nome(m)}`).join("\n");
    const resp = await pedirTexto(`Pedido ${p.orderNumber ?? ""} ${p.customerName ?? ""}\nHoje está com: ${nome(noDia(p.motoboyId) ?? { id: "", fullName: "—", nickname: null })}.\n\nPassar pra qual motoboy? Digite o número:\n${lista}`);
    if (!resp) return;
    const novo = outros[Number.parseInt(resp, 10) - 1];
    if (!novo) return void avisar("Número inválido.");
    const motivo = await pedirTexto(`Passar a entrega pra ${nome(novo)}? O valor e a foto continuam os mesmos. Motivo (opcional):`, { opcional: true, botao: "Passar" });
    if (motivo === null) return;
    if (await chamar(`/api/delivery/pedidos/${p.id}/motoboy`, { motoboyId: novo.id, reason: motivo })) void avisar(`Entrega passada pra ${nome(novo)}.`);
    load();
  }
  async function retorno(r: Rota) {
    await chamar(`/api/delivery/rotas/${r.id}/retorno`);
    load();
  }

  if (dia === undefined) return <p className="text-carvao-500">Carregando…</p>;
  if (dia === null) {
    return (
      <div className="card">
        <p className="font-semibold text-carvao-900">Não há expediente aberto hoje.</p>
        <Link href="/delivery/expediente/abrir" className="btn-primary mt-3 block text-center">Abrir expediente</Link>
      </div>
    );
  }

  const noDia = (id: string) => dia.motoboys.find((m) => m.id === id) ?? todos.find((m) => m.id === id);
  const todosParaEscolher = todos;

  if (reenvio) {
    return <ReenvioRapidoForm pedido={reenvio.pedido} motoboys={todos} onDone={() => { setReenvio(null); load(); }} onCancel={() => setReenvio(null)} />;
  }

  if (form) {
    return <PedidoForm {...form} onDone={() => { setForm(null); load(); }} onCancel={() => setForm(null)} />;
  }

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-semibold text-vinho-500">Entregas de hoje</h1>

      <div className="card">
        <div className="grid grid-cols-4 gap-2 text-center">
          <div><p className="font-display text-xl font-semibold text-vinho-500">{dia.resumo.ifood}</p><p className="text-[11px] text-carvao-500">iFood</p></div>
          <div><p className="font-display text-xl font-semibold text-vinho-500">{dia.resumo.manuais}</p><p className="text-[11px] text-carvao-500">Manuais</p></div>
          <div><p className={`font-display text-xl font-semibold ${dia.resumo.pendentes ? "text-crosta-600" : "text-vinho-500"}`}>{dia.resumo.pendentes}</p><p className="text-[11px] text-carvao-500">A conferir</p></div>
          <div><p className="font-display text-base font-semibold text-vinho-500">{formatBRL(dia.resumo.totalInternoCents)}</p><p className="text-[11px] text-carvao-500">Taxas (motoboys)</p></div>
        </div>
      </div>

      {nivel === "ADMIN" && dia.resumo.pendentes > 0 && (
        <button onClick={aprovarTodas} className="btn-primary w-full text-sm">Aprovar todas as entregas ({dia.resumo.pendentes})</button>
      )}

      <PedidoRapido motoboys={todosParaEscolher} obterRota={obterRota} onNovoMotoboy={novoMotoboy} onSalvo={load} />
      {erro && <p className="text-sm text-vinho-500">{erro}</p>}

      <button onClick={() => setReenvio({ pedido: null })} className="btn-secondary w-full text-sm">Reenvio de pedido que não está cadastrado</button>

      <details className="card">
        <summary className="cursor-pointer text-sm font-semibold text-carvao-700">Entrega manual (balcão, telefone, site)</summary>
        <div className="mt-2 space-y-2">
          <select className="field-input" value={escolhido} onChange={(e) => setEscolhido(e.target.value)}>
            <option value="">Escolher motoboy…</option>
            {todosParaEscolher.map((m) => <option key={m.id} value={m.id}>{nome(m)}</option>)}
          </select>
          <button disabled={!escolhido} onClick={() => setForm({ motoboy: { id: escolhido, nome: nome(noDia(escolhido)!) }, routeId: null, source: "MANUAL" })} className="btn-secondary w-full text-sm">Registrar entrega manual</button>
          {erro && <p className="text-sm text-vinho-500">{erro}</p>}
        </div>
      </details>

      {dia.motoboys.map((m) => {
        const rotas = dia.rotas.filter((r) => r.motoboyId === m.id);
        const soltos = dia.pedidos.filter((p) => p.motoboyId === m.id && !p.routeId);
        if (rotas.length === 0 && soltos.length === 0) return null;
        const total = dia.pedidos.filter((p) => p.motoboyId === m.id && p.status === "ATIVO").reduce((a, p) => a + (p.internalFeeCents ?? 0), 0);

        const linha = (p: Pedido) => (
          <div key={p.id} className={`border-t border-carvao-100 py-2 first:border-0 ${p.status === "CANCELADO" ? "opacity-50" : ""}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-carvao-900">
                  {p.source === "MANUAL" ? "Manual" : "iFood"} {p.orderNumber && `#${p.orderNumber}`} · {p.neighborhoodRaw}
                </p>
                <p className="text-xs text-carvao-500">
                  {p.customerName}
                  {p.ifoodFeeCents != null && ` · iFood ${formatBRL(p.ifoodFeeCents)}`}
                  {p.alreadyInOwnSite && " · já no site próprio"}
                </p>
              </div>
              <p className="shrink-0 font-display text-base font-semibold text-vinho-500">
                {p.internalFeeCents != null ? formatBRL(p.internalFeeCents) : "—"}{p.feeProvisional && "*"}
              </p>
            </div>
            {p.status === "CANCELADO" && <p className="text-xs font-semibold text-vinho-500">Cancelado: {p.cancelReason}</p>}
            {p.status === "ATIVO" && p.reviewStatus === "PENDENTE" && (
              <ul className="mt-1 list-disc pl-4 text-xs text-crosta-600">{p.reviewReasons.map((c) => <li key={c}>{rotuloMotivo(c)}</li>)}</ul>
            )}
            {p.reviewStatus === "APROVADO" && <p className="text-xs font-semibold text-oliva-500">Conferido pela Administração</p>}
            <div className="mt-1 flex gap-3 text-xs font-semibold">
              <a href={`/api/delivery/evidence/${p.evidenceId}`} target="_blank" rel="noreferrer" className="text-carvao-700 hover:underline">Ver comanda</a>
              {p.status === "ATIVO" && <button onClick={() => setReenvio({ pedido: { id: p.id, numero: p.orderNumber, cliente: p.customerName, motoboyNome: nome(noDia(p.motoboyId) ?? { id: "", fullName: "—", nickname: null }) } })} className="text-carvao-700 hover:underline">Registrar reenvio</button>}
              {p.status === "ATIVO" && (nivel === "ADMIN"
                ? <button onClick={() => cancelar(p)} className="text-vinho-500 hover:underline">Cancelar</button>
                : <button onClick={() => pedirCorrecao("CANCELAR_PEDIDO", p.id, `Pedir à Administração para cancelar o pedido ${p.orderNumber ?? ""} de ${p.customerName ?? "cliente"}.`)} className="text-vinho-500 hover:underline">Pedir correção</button>)}
              {p.status === "ATIVO" && (nivel === "ADMIN"
                ? <button onClick={() => trocarMotoboy(p)} className="text-carvao-700 hover:underline">Passar pra outro motoboy</button>
                : <button onClick={() => pedirTrocaMotoboy(p.id, `Entrega ${p.orderNumber ? `#${p.orderNumber} ` : ""}de ${p.customerName ?? "cliente"}. Hoje está com ${nome(noDia(p.motoboyId) ?? { id: "", fullName: "—", nickname: null })}.`, p.motoboyId, todos.map((m) => ({ id: m.id, nome: nome(m) })))} className="text-carvao-700 hover:underline">Pedir troca de motoboy</button>)}
              {nivel === "ADMIN" && p.status === "ATIVO" && p.reviewStatus === "PENDENTE" && <button onClick={() => aprovar(p)} className="text-oliva-500 hover:underline">Aprovar</button>}
              {p.status === "ATIVO" && (nivel === "ADMIN"
                ? <button onClick={() => alterarValor(p)} className="text-carvao-700 hover:underline">Alterar valor</button>
                : <button onClick={() => pedirAlteracaoTaxa(p.id, `Entrega ${p.orderNumber ? `#${p.orderNumber} ` : ""}de ${p.customerName ?? "cliente"} (${p.neighborhoodRaw ?? ""}).`, p.internalFeeCents)} className="text-carvao-700 hover:underline">Pedir alterar valor</button>)}
            </div>
          </div>
        );

        return (
          <div key={m.id} className="card">
            <div className="mb-1 flex items-center justify-between">
              <p className="font-display text-lg font-semibold text-vinho-500">{nome(m)}</p>
              <p className="text-sm font-semibold text-carvao-900">{formatBRL(total)}</p>
            </div>
            {rotas.map((r, i) => {
              const peds = dia.pedidos.filter((p) => p.routeId === r.id);
              const totalRota = peds.filter((p) => p.status === "ATIVO").reduce((a, p) => a + (p.internalFeeCents ?? 0), 0);
              return (
                <div key={r.id} className="mt-2 rounded-card bg-crosta-50 p-2">
                  <div className="flex items-center justify-between text-xs text-carvao-700">
                    <span className="font-semibold">Rota {i + 1} · saiu {hora(r.departedAt)}{r.returnedAt ? ` · voltou ${hora(r.returnedAt)}` : " · em rota"}</span>
                    <span className="font-semibold">{formatBRL(totalRota)}</span>
                  </div>
                  {peds.map(linha)}
                  <div className="mt-1 flex gap-3 text-xs font-semibold">
                    <button onClick={() => setForm({ motoboy: { id: m.id, nome: nome(m) }, routeId: r.id, source: "IFOOD" })} className="text-vinho-500 hover:underline">+ Pedido</button>
                    {!r.returnedAt && <button onClick={() => retorno(r)} className="text-carvao-700 hover:underline">Registrar retorno</button>}
                  </div>
                </div>
              );
            })}
            {soltos.length > 0 && <div className="mt-2"><p className="text-xs font-semibold text-carvao-500">Pedidos fora de rota</p>{soltos.map(linha)}</div>}
          </div>
        );
      })}
      <p className="text-[11px] text-carvao-500">* taxa provisória: fica a revisar pela Administração.</p>
    </div>
  );
}
