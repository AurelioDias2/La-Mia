"use client";

import { useEffect, useState } from "react";
import { PhotoCapture } from "@/components/PhotoCapture";
import { DESTINOS_PRODUTO, ORIGENS_PEDIDO, TIPOS_ERRO } from "@/lib/delivery-labels";
import { formatBRL, parseBRL } from "@/lib/money";

type Motoboy = { id: string; fullName: string; nickname: string | null };
type Rota = { id: string; motoboyId: string; departedAt: string; returnedAt: string | null };
type Item = { nome: string; qtd: number; unitCents: number | null; totalCents: number | null; derivado: boolean };
type Leitura = {
  status: "LIDO" | "PARCIAL" | "FALHOU"; itens: Item[]; taxaEntregaCents: number | null; numeroPedido: string | null; cliente: string | null;
  descontoOuCombo: boolean; qualidadeFoto: "boa" | "ruim" | null; origemSugerida?: "IFOOD" | "SITE_PROPRIO" | null;
};
type Linha = { key: number; nome: string; qtd: string; unit: string; reenviado: string; devolvido: string; perdido: string; destino: string; daComanda: boolean };

const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",");
const nomeMoto = (m: Motoboy) => m.nickname || m.fullName;
const hora = (d: string) => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

export function ReenvioForm({
  motoboys, rotas, onDone, onCancel,
}: { motoboys: Motoboy[]; rotas: Rota[]; onDone: () => void; onCancel: () => void }) {
  const [origin, setOrigin] = useState("");
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [lendo, setLendo] = useState(false);
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [motoboyId, setMotoboyId] = useState("");
  const [motoboyOriginalId, setMotoboyOriginalId] = useState("");
  const [rotaId, setRotaId] = useState(""); // id da rota ou "NOVA"
  const [f, setF] = useState({
    originalOrderNumber: "", customerName: "", errorType: "", description: "", sector: "", involvedName: "",
    comandaDeliveryFee: "", reentregaFee: "", returnFee: "", returnMotoboyId: "", otherExpense: "", otherExpenseNote: "",
  });
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const rotasDoMotoboy = rotas.filter((r) => r.motoboyId === motoboyId);

  // Foto enviada → lê produtos e preços com IA. Se falhar, segue manual (a foto continua obrigatória).
  useEffect(() => {
    if (!fotoId) { setLeitura(null); return; }
    let cancelado = false;
    (async () => {
      setLendo(true);
      try {
        const res = await fetch("/api/delivery/comandas/ler-produtos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ evidenceId: fotoId }) });
        const d = await res.json();
        if (cancelado) return;
        if (d.desligada) return; // IA desligada: tudo manual
        if (!res.ok) throw new Error();
        const l: Leitura = d.leitura;
        setLeitura(l);
        // Sugere a origem pelo canal impresso na comanda, sem sobrescrever o que a pessoa já escolheu.
        if (l.origemSugerida) setOrigin((o) => o || l.origemSugerida!);
        setF((x) => ({
          ...x,
          originalOrderNumber: x.originalOrderNumber || l.numeroPedido || "",
          customerName: x.customerName || l.cliente || "",
          comandaDeliveryFee: x.comandaDeliveryFee || (l.taxaEntregaCents != null ? reais(l.taxaEntregaCents) : ""),
        }));
      } catch {
        if (!cancelado) setLeitura({ status: "FALHOU", itens: [], taxaEntregaCents: null, numeroPedido: null, cliente: null, descontoOuCombo: false, qualidadeFoto: null });
      } finally {
        if (!cancelado) setLendo(false);
      }
    })();
    return () => { cancelado = true; };
  }, [fotoId]);

  let chave = linhas.reduce((m, l) => Math.max(m, l.key), 0);
  const novaLinha = (o: Partial<Linha> = {}): Linha => ({ key: ++chave, nome: "", qtd: "1", unit: "", reenviado: "", devolvido: "", perdido: "", destino: "", daComanda: false, ...o });
  const atualizar = (key: number, campo: keyof Linha, v: string) => setLinhas((ls) => ls.map((l) => (l.key === key ? { ...l, [campo]: v } : l)));

  const totalProdutos = linhas.reduce((a, l) => {
    const q = parseInt(l.qtd, 10), u = l.unit.trim() ? parseBRL(l.unit) : null;
    return a + (Number.isInteger(q) && q > 0 && u !== null ? q * u : 0);
  }, 0);
  const cent = (t: string) => (t.trim() ? parseBRL(t) ?? 0 : 0);
  const reentrega = cent(f.reentregaFee), retorno = cent(f.returnFee), outras = cent(f.otherExpense);
  const total = totalProdutos + reentrega + retorno + outras;

  const linhasOk = linhas.length > 0 && linhas.every((l) => l.nome.trim() && parseInt(l.qtd, 10) >= 1);
  const pronto = !!fotoId && !lendo && !!origin && !!motoboyId && !!rotaId && !!f.errorType && f.description.trim().length >= 5 && f.reentregaFee.trim().length > 0 && linhasOk;

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      let routeId = rotaId;
      if (rotaId === "NOVA") {
        const r = await fetch("/api/delivery/rotas", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motoboyId }) });
        const d = await r.json();
        if (!r.ok) throw new Error(d?.message ?? "Não foi possível criar a rota.");
        routeId = d.id;
      }
      const num = (t: string) => { const n = parseInt(t, 10); return Number.isInteger(n) && n >= 0 ? n : 0; };
      const res = await fetch("/api/delivery/reenvios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin, motoboyId, originalMotoboyId: motoboyOriginalId || null, routeId, evidenceId: fotoId, ...f, returnMotoboyId: f.returnMotoboyId || null,
          products: linhas.map((l) => ({ name: l.nome, qtyAffected: num(l.qtd), qtyResent: num(l.reenviado), qtyReturned: num(l.devolvido), qtyLost: num(l.perdido), unitPrice: l.unit, destination: l.destino || null })),
        }),
      });
      if (res.ok) return onDone();
      throw new Error((await res.json().catch(() => null))?.message ?? "Não foi possível registrar.");
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível registrar.");
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="card space-y-3">
      <p className="font-display text-lg font-semibold text-vinho-500">Reenvio de pedido errado</p>

      <div>
        <label className="field-label">De onde veio o pedido</label>
        <select className="field-input" value={origin} onChange={(e) => setOrigin(e.target.value)} required>
          <option value="">Escolher…</option>
          {Object.entries(ORIGENS_PEDIDO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>

      <PhotoCapture kind="COMANDA_REENVIO" label="Foto da comanda reimpressa, com o valor da entrega e dos cookies (obrigatória)" onChange={setFotoId} />
      {leitura?.origemSugerida && <p className="text-xs text-carvao-500">Pela comanda, a origem parece ser: {ORIGENS_PEDIDO[leitura.origemSugerida]}. Confira.</p>}
      {lendo && <p className="text-sm text-carvao-500">Lendo produtos e valores da comanda…</p>}
      {leitura?.status === "FALHOU" && (
        <p className="rounded-card bg-crosta-50 p-2 text-xs text-carvao-700">
          Não foi possível ler os produtos da fotografia. Digite os cookies e os valores abaixo — a foto continua guardada e o registro vai para conferência.
        </p>
      )}
      {leitura && leitura.status === "PARCIAL" && <p className="rounded-card bg-crosta-50 p-2 text-xs text-carvao-700">A leitura ficou incompleta (algum valor não apareceu). Confira e complete na mão.</p>}
      {leitura?.descontoOuCombo && <p className="text-xs text-vinho-500">A comanda tem desconto/combo: o valor por cookie pode não ser exato. Confira.</p>}
      {leitura?.qualidadeFoto === "ruim" && <p className="text-xs text-vinho-500">A foto parece ruim (borrada ou cortada). Confira com atenção.</p>}

      {leitura && leitura.itens.length > 0 && (
        <div className="rounded-card border border-carvao-100 p-2">
          <p className="mb-1 text-xs font-semibold text-carvao-500">Itens lidos da comanda — toque no que foi enviado errado</p>
          {leitura.itens.map((i) => (
            <div key={i.nome} className="flex items-center justify-between gap-2 border-t border-carvao-100 py-1 text-sm first:border-0">
              <span>{i.qtd}× {i.nome} <span className="text-xs text-carvao-500">{i.unitCents != null ? `${formatBRL(i.unitCents)} cada${i.derivado ? " (calculado)" : ""}` : "sem valor"}</span></span>
              <button
                type="button"
                disabled={linhas.some((l) => l.nome === i.nome)}
                onClick={() => setLinhas((ls) => [...ls, novaLinha({ nome: i.nome, unit: i.unitCents != null ? reais(i.unitCents) : "", daComanda: true })])}
                className="shrink-0 text-xs font-semibold text-vinho-500 hover:underline disabled:text-carvao-300"
              >
                {linhas.some((l) => l.nome === i.nome) ? "Adicionado" : "Foi errado"}
              </button>
            </div>
          ))}
          {leitura.taxaEntregaCents != null && <p className="mt-1 text-xs text-carvao-500">Valor da entrega na comanda: {formatBRL(leitura.taxaEntregaCents)}</p>}
        </div>
      )}

      <div>
        <p className="field-label">Cookies enviados errados</p>
        {linhas.length === 0 && <p className="text-xs text-carvao-500">Toque em "Foi errado" acima, ou adicione na mão.</p>}
        {linhas.map((l) => {
          const q = parseInt(l.qtd, 10), u = l.unit.trim() ? parseBRL(l.unit) : null;
          return (
            <div key={l.key} className="mb-2 rounded-card bg-crosta-50 p-2">
              <div className="grid grid-cols-[1fr_4rem_5rem] gap-2">
                <input className="field-input py-1.5 text-sm" placeholder="Produto (ex: Red Ninho)" value={l.nome} onChange={(e) => atualizar(l.key, "nome", e.target.value)} />
                <input className="field-input py-1.5 text-sm" inputMode="numeric" placeholder="Qtd" value={l.qtd} onChange={(e) => atualizar(l.key, "qtd", e.target.value)} />
                <input className="field-input py-1.5 text-sm" inputMode="decimal" placeholder="R$ cada" value={l.unit} onChange={(e) => atualizar(l.key, "unit", e.target.value)} />
              </div>
              <div className="mt-1 grid grid-cols-3 gap-2">
                <input className="field-input py-1 text-xs" inputMode="numeric" placeholder="Reenviados" value={l.reenviado} onChange={(e) => atualizar(l.key, "reenviado", e.target.value)} />
                <input className="field-input py-1 text-xs" inputMode="numeric" placeholder="Devolvidos" value={l.devolvido} onChange={(e) => atualizar(l.key, "devolvido", e.target.value)} />
                <input className="field-input py-1 text-xs" inputMode="numeric" placeholder="Perdidos" value={l.perdido} onChange={(e) => atualizar(l.key, "perdido", e.target.value)} />
              </div>
              <div className="mt-1 flex items-center gap-2">
                <select className="field-input py-1 text-xs" value={l.destino} onChange={(e) => atualizar(l.key, "destino", e.target.value)}>
                  <option value="">O que aconteceu com o produto?</option>
                  {Object.entries(DESTINOS_PRODUTO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <button type="button" onClick={() => setLinhas((ls) => ls.filter((x) => x.key !== l.key))} className="shrink-0 text-xs font-semibold text-vinho-500">Remover</button>
              </div>
              <p className="mt-1 text-xs text-carvao-500">
                {Number.isInteger(q) && q > 0 && u !== null ? `${q} × ${formatBRL(u)} = ${formatBRL(q * u)}` : "Sem valor unitário — o item não entra na soma e fica pendente"}
              </p>
            </div>
          );
        })}
        <button type="button" onClick={() => setLinhas((ls) => [...ls, novaLinha()])} className="text-xs font-semibold text-vinho-500 hover:underline">+ Adicionar produto na mão</button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div><label className="field-label">Nº do pedido original</label><input className="field-input" value={f.originalOrderNumber} onChange={set("originalOrderNumber")} /></div>
        <div><label className="field-label">Cliente</label><input className="field-input" value={f.customerName} onChange={set("customerName")} /></div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="field-label">Motoboy que vai fazer o reenvio (recebe a taxa)</label>
          <select className="field-input" value={motoboyId} onChange={(e) => { setMotoboyId(e.target.value); setRotaId(""); }} required>
            <option value="">Escolher…</option>
            {motoboys.map((m) => <option key={m.id} value={m.id}>{nomeMoto(m)}</option>)}
          </select>
        </div>
        <div>
          <label className="field-label">Rota</label>
          <select className="field-input" value={rotaId} onChange={(e) => setRotaId(e.target.value)} disabled={!motoboyId} required>
            <option value="">Escolher…</option>
            {rotasDoMotoboy.map((r, i) => <option key={r.id} value={r.id}>Rota {i + 1} · saiu {hora(r.departedAt)}</option>)}
            <option value="NOVA">+ Nova rota agora</option>
          </select>
        </div>
      </div>

      <div>
        <label className="field-label">Motoboy que levou o pedido errado (opcional)</label>
        <select className="field-input" value={motoboyOriginalId} onChange={(e) => setMotoboyOriginalId(e.target.value)}>
          <option value="">Não sei / não precisa</option>
          {motoboys.map((m) => <option key={m.id} value={m.id}>{nomeMoto(m)}</option>)}
        </select>
        <p className="mt-1 text-xs text-carvao-500">É só pra registro. A taxa da reentrega é paga ao motoboy que faz o reenvio, mesmo que a nota esteja no nome de outro.</p>
      </div>

      <div>
        <label className="field-label">Tipo de erro</label>
        <select className="field-input" value={f.errorType} onChange={set("errorType")} required>
          <option value="">Escolher…</option>
          {Object.entries(TIPOS_ERRO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div><label className="field-label">O que aconteceu (justifique)</label><textarea className="field-input" rows={2} value={f.description} onChange={set("description")} required /></div>
      <div className="grid grid-cols-2 gap-2">
        <div><label className="field-label">Setor relacionado</label><input className="field-input" value={f.sector} onChange={set("sector")} /></div>
        <div><label className="field-label">Funcionário envolvido</label><input className="field-input" value={f.involvedName} onChange={set("involvedName")} /></div>
      </div>
      <p className="-mt-2 text-xs text-carvao-500">Citar alguém não confirma culpa: fica "em apuração" até a Administração decidir.</p>

      <div className="grid grid-cols-2 gap-2">
        <div><label className="field-label">Valor da entrega na comanda (R$)</label><input className="field-input" inputMode="decimal" value={f.comandaDeliveryFee} onChange={set("comandaDeliveryFee")} /></div>
        <div><label className="field-label">Taxa adicional da reentrega (R$)</label><input className="field-input" inputMode="decimal" value={f.reentregaFee} onChange={set("reentregaFee")} required /></div>
        <div><label className="field-label">Taxa de retorno (R$, se houve)</label><input className="field-input" inputMode="decimal" value={f.returnFee} onChange={set("returnFee")} /></div>
        {retorno > 0 && (
          <div>
            <label className="field-label">Quem fez o retorno</label>
            <select className="field-input" value={f.returnMotoboyId} onChange={set("returnMotoboyId")}>
              <option value="">O mesmo do reenvio</option>
              {motoboys.map((m) => <option key={m.id} value={m.id}>{nomeMoto(m)}</option>)}
            </select>
          </div>
        )}
        <div><label className="field-label">Outras despesas (R$)</label><input className="field-input" inputMode="decimal" value={f.otherExpense} onChange={set("otherExpense")} /></div>
        {outras > 0 && <div><label className="field-label">Qual despesa?</label><input className="field-input" value={f.otherExpenseNote} onChange={set("otherExpenseNote")} /></div>}
      </div>

      <div className="rounded-card border border-carvao-100 bg-white p-2 text-sm">
        <p className="flex justify-between"><span>Cookies afetados (preço da comanda)</span><span className="font-semibold">{formatBRL(totalProdutos)}</span></p>
        <p className="flex justify-between"><span>Taxa de reentrega</span><span>{formatBRL(reentrega)}</span></p>
        {retorno > 0 && <p className="flex justify-between"><span>Taxa de retorno</span><span>{formatBRL(retorno)}</span></p>}
        {outras > 0 && <p className="flex justify-between"><span>Outras despesas</span><span>{formatBRL(outras)}</span></p>}
        <p className="mt-1 flex justify-between border-t border-carvao-100 pt-1 font-semibold text-vinho-500"><span>Valor total da ocorrência</span><span>{formatBRL(total)}</span></p>
        <p className="mt-1 text-xs text-carvao-500">No pagamento do motoboy entra só {formatBRL(reentrega + retorno)} (as taxas). O valor dos cookies não vai pro motoboy.</p>
      </div>

      {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={enviando || !pronto} className="btn-primary flex-1">{enviando ? "Salvando…" : "Registrar reenvio"}</button>
        <button type="button" onClick={onCancel} className="btn-secondary flex-1">Cancelar</button>
      </div>
      {!fotoId && <p className="text-center text-xs text-carvao-500">Envie a foto da comanda pra liberar o botão — sem foto não dá pra justificar o reenvio.</p>}
    </form>
  );
}
