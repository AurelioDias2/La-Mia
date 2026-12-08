"use client";

import { useEffect, useRef, useState } from "react";
import { PhotoCapture } from "@/components/PhotoCapture";
import { lerComandaGratis } from "@/lib/ocr-cliente";
import { formatBRL, parseBRL } from "@/lib/money";
import { confirmarAcao } from "@/lib/dialogo";

type Motoboy = { id: string; fullName: string; nickname: string | null };
type Bairro = { id: string; name: string; internalFeeCents: number };
type Leitura = {
  status: "LIDO" | "PARCIAL" | "FALHOU";
  campos: { orderNumber: string | null; customerName: string | null; address: string | null; neighborhood: string | null; dateTime: string | null };
  origemSugerida?: "IFOOD" | "SITE_PROPRIO" | null;
};

const nome = (m: Motoboy) => m.nickname || m.fullName;
const CHAVE_MOTOBOY = "delivery:ultimoMotoboy";

/**
 * Registro rápido de pedido do iFood: cliente, foto, valor da entrega, motoboy → Enviar.
 * O resto (número, endereço, bairro, horário) a IA lê da foto; a rota do motoboy é criada/usada sozinha.
 * O bairro só aparece pra preencher quando a IA não achou na tabela de taxas.
 */
export function PedidoRapido({
  motoboys, obterRota, onNovoMotoboy, onSalvo,
}: {
  motoboys: Motoboy[];
  obterRota: (motoboyId: string) => Promise<string | null>;
  onNovoMotoboy: (nome: string) => Promise<Motoboy | null>;
  onSalvo: () => void;
}) {
  const [motoboyId, setMotoboyId] = useState("");
  const [cliente, setCliente] = useState("");
  const [valor, setValor] = useState("");
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [fotoKey, setFotoKey] = useState(0);
  const [lendo, setLendo] = useState(false);
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [bairro, setBairro] = useState<Bairro | null>(null);
  const [bairroTexto, setBairroTexto] = useState("");
  const [sugestoes, setSugestoes] = useState<Bairro[]>([]);
  const [novoNome, setNovoNome] = useState<string | null>(null); // não-nulo = digitando motoboy novo
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const clienteTocado = useRef(false);

  // Lembra o último motoboy (a atendente quase sempre lança vários seguidos).
  useEffect(() => {
    try { const v = localStorage.getItem(CHAVE_MOTOBOY); if (v) setMotoboyId(v); } catch { /* sem armazenamento: segue sem lembrar */ }
  }, []);
  useEffect(() => {
    if (motoboyId && motoboys.length > 0 && !motoboys.some((m) => m.id === motoboyId)) setMotoboyId("");
  }, [motoboys, motoboyId]);

  // Foto enviada → a IA lê; se falhar, segue com o que a atendente digitou (a foto continua valendo).
  useEffect(() => {
    if (!fotoId) { setLeitura(null); setBairro(null); setBairroTexto(""); setSugestoes([]); return; }
    let cancelado = false;
    (async () => {
      setLendo(true);
      try {
        const res = await fetch("/api/delivery/comandas/ler", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ evidenceId: fotoId }) });
        let d = await res.json();
        if (cancelado) return;
        // IA desligada ou sem resposta: tenta a leitura GRATUITA no aparelho (OCR). Se também não der, segue manual.
        if (d.desligada || d.leitura?.status === "FALHOU") {
          const g = await lerComandaGratis(fotoId);
          if (cancelado) return;
          if (!g) { if (d.desligada) return; } else d = g;
        }
        if (!res.ok) throw new Error();
        const l: Leitura = d.leitura;
        setLeitura(l);
        if (!clienteTocado.current && l.campos.customerName) setCliente(l.campos.customerName);
        if (l.campos.neighborhood) {
          const exato = (d.bairro.sugestoes as Bairro[]).find((b) => b.id === d.bairro.exatoId);
          if (exato) { setBairro(exato); setBairroTexto(exato.name); }
          else { setBairroTexto(l.campos.neighborhood); setSugestoes(d.bairro.sugestoes); }
        }
      } catch {
        if (!cancelado) setLeitura({ status: "FALHOU", campos: { orderNumber: null, customerName: null, address: null, neighborhood: null, dateTime: null } });
      } finally {
        if (!cancelado) setLendo(false);
      }
    })();
    return () => { cancelado = true; };
  }, [fotoId]);

  // Busca de bairro enquanto digita (só quando a IA não achou).
  useEffect(() => {
    if (bairro && bairro.name === bairroTexto) return;
    const q = bairroTexto.trim();
    if (q.length < 2) { setSugestoes([]); return; }
    const t = setTimeout(async () => {
      const r = await fetch(`/api/delivery/bairros?q=${encodeURIComponent(q)}`);
      if (r.ok) setSugestoes((await r.json()).slice(0, 6));
    }, 250);
    return () => clearTimeout(t);
  }, [bairroTexto, bairro]);

  const precisaBairro = !bairro; // tudo manual: o bairro é sempre digitado e escolhido na lista
  const foraDaTabela = precisaBairro && bairroTexto.trim().length > 1 && sugestoes.length === 0;
  const pronto =
    !!motoboyId && !!fotoId && !lendo && cliente.trim().length >= 2 &&
    (!!bairro || (bairroTexto.trim().length > 1 && (!foraDaTabela || valor.trim().length > 0)));

  async function adicionarMotoboy() {
    if (!novoNome || novoNome.trim().length < 2) return;
    const m = await onNovoMotoboy(novoNome.trim());
    if (m) { setMotoboyId(m.id); setNovoNome(null); }
  }

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (enviando || !pronto) return;
    const escolhido = motoboys.find((x) => x.id === motoboyId);
    const quem = escolhido ? nome(escolhido) : "esse motoboy";
    if (!(await confirmarAcao(`A entrega de ${cliente.trim() || "cliente"}${bairroTexto.trim() ? ` (${bairroTexto.trim()})` : ""} é realmente para ${quem}?`, { titulo: "Confirmar motoboy", botao: `Sim, é para ${quem}` }))) return;
    setEnviando(true); setErro(null); setOk(null);
    try {
      const routeId = await obterRota(motoboyId);
      if (!routeId) throw new Error("Não foi possível abrir a rota do motoboy.");
      const c = leitura?.campos;
      const res = await fetch("/api/delivery/pedidos", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          motoboyId, routeId, source: "IFOOD", evidenceId: fotoId,
          orderNumber: "", customerName: cliente, address: c?.address ?? "", dateTime: c?.dateTime ?? "",
          neighborhoodId: bairro?.id ?? null, neighborhoodRaw: bairroTexto, ifoodFee: "", typedFee: valor,
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? "Não foi possível registrar.");
      try { localStorage.setItem(CHAVE_MOTOBOY, motoboyId); } catch { /* ok */ }
      const m = motoboys.find((x) => x.id === motoboyId);
      setOk(`Salvo: ${cliente.trim()} · ${m ? nome(m) : ""} · ${formatBRL(parseBRL(valor) ?? 0)}`);
      setCliente(""); setValor(""); setBairro(null); setBairroTexto(""); setSugestoes([]); setFotoId(null); setFotoKey((k) => k + 1); clienteTocado.current = false;
      onSalvo();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível registrar.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="card space-y-3">
      <p className="text-sm font-semibold text-carvao-900">Pedido do iFood</p>
      {ok && <p className="rounded-card bg-oliva-500/10 p-2 text-sm font-semibold text-oliva-500">{ok}</p>}

      <div>
        <label className="field-label">Nome da cliente</label>
        <input className="field-input" value={cliente} onChange={(e) => { clienteTocado.current = true; setCliente(e.target.value); }} autoComplete="off" />
      </div>

      <PhotoCapture key={fotoKey} kind="COMANDA" label="Foto do pedido (obrigatória)" onChange={setFotoId} />
      {lendo && <p className="text-xs text-carvao-500">Lendo a foto…</p>}
      {leitura && !lendo && leitura.status !== "FALHOU" && (
        <p className="text-xs text-carvao-500">
          Lido da foto{leitura.campos.orderNumber ? `: pedido ${leitura.campos.orderNumber}` : ""}{bairro ? ` · ${bairro.name}` : ""}.
        </p>
      )}
      {leitura?.status === "FALHOU" && <p className="text-xs text-carvao-500">Não consegui ler a foto — sem problema, preencha o bairro abaixo. O pedido vai pra conferência.</p>}
      {leitura?.origemSugerida === "SITE_PROPRIO" && (
        <p className="rounded-card bg-crosta-50 p-2 text-xs font-semibold text-vinho-500">Essa comanda parece ser do site próprio, não do iFood. Confira antes de enviar, pra não contar em dobro.</p>
      )}

      {(
        <div>
          <label className="field-label">Bairro</label>
          <input className="field-input" value={bairroTexto} onChange={(e) => { setBairro(null); setBairroTexto(e.target.value); }} placeholder="Digite e escolha na lista" />
          {sugestoes.length > 0 && (
            <div className="mt-1 overflow-hidden rounded-card border border-carvao-100 bg-white">
              {sugestoes.map((b) => (
                <button type="button" key={b.id} onClick={() => { setBairro(b); setBairroTexto(b.name); setSugestoes([]); }} className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-crosta-50">
                  <span>{b.name}</span><span className="text-carvao-500">{formatBRL(b.internalFeeCents)}</span>
                </button>
              ))}
            </div>
          )}
          {bairro && <p className="mt-1 text-xs font-semibold text-oliva-500">Valor do bairro pro motoboy (tabela): {formatBRL(bairro.internalFeeCents)}</p>}
        </div>
      )}

      {(() => {
        const digitado = parseBRL(valor);
        const diferente = !!bairro && digitado !== null && digitado !== bairro.internalFeeCents;
        return (
          <div>
            <label className="field-label">{foraDaTabela ? "Valor da entrega (R$) — bairro fora da tabela" : "Valor da entrega (R$)"}{foraDaTabela ? "" : " — se não digitar, vale a tabela"}</label>
            <input className="field-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder={bairro ? `Tabela: ${formatBRL(bairro.internalFeeCents)}` : "Ex: 8,00"} />
            {foraDaTabela && <p className="mt-1 text-xs text-carvao-500">Esse bairro não está na tabela: o valor digitado fica marcado pra Administração analisar ao fechar o caixa.</p>}
            {diferente && <p className="mt-1 text-xs font-semibold text-vinho-500">Diferente da tabela ({formatBRL(bairro!.internalFeeCents)}): vai pra análise ao fechar o caixa.</p>}
            <p className="mt-1 text-[11px] text-carvao-500">É o valor que a loja paga ao motoboy. O valor que aparece na foto do iFood é lido à parte e só fica guardado.</p>
          </div>
        );
      })()}

      <div>
        <label className="field-label">Motoboy</label>
        {novoNome === null ? (
          <select className="field-input" value={motoboyId} onChange={(e) => (e.target.value === "__novo" ? setNovoNome("") : setMotoboyId(e.target.value))}>
            <option value="">Quem saiu com o pedido?</option>
            {motoboys.map((m) => <option key={m.id} value={m.id}>{nome(m)}</option>)}
            <option value="__novo">+ Cadastrar motoboy novo</option>
          </select>
        ) : (
          <div className="flex gap-2">
            <input className="field-input flex-1" autoFocus value={novoNome} onChange={(e) => setNovoNome(e.target.value)} placeholder="Nome do motoboy" />
            <button type="button" onClick={adicionarMotoboy} className="btn-primary px-3 text-sm">Salvar</button>
            <button type="button" onClick={() => setNovoNome(null)} className="btn-secondary px-3 text-sm">Voltar</button>
          </div>
        )}
      </div>

      {erro && <p className="text-sm text-vinho-500">{erro}</p>}
      <button type="submit" disabled={!pronto || enviando} className="btn-primary w-full">{enviando ? "Enviando…" : "Enviar"}</button>
    </form>
  );
}
