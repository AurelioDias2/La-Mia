"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PhotoCapture } from "@/components/PhotoCapture";
import { PendenciasAviso } from "@/components/PendenciasAviso";
import { EncomendasAviso } from "@/components/EncomendasAviso";
import { formatBRL, parseBRL } from "@/lib/money";

type Motoboy = { id: string; fullName: string; nickname: string | null; modality: "FIXO" | "EXTRA"; active: boolean };

export default function AbrirExpediente() {
  const router = useRouter();
  const [motoboys, setMotoboys] = useState<Motoboy[]>([]);
  const [escolhidos, setEscolhidos] = useState<Set<string>>(new Set());
  const [valor, setValor] = useState("");
  const [fotoId, setFotoId] = useState<string | null>(null);
  const [atendente, setAtendente] = useState("");
  const [obs, setObs] = useState("");
  const [anterior, setAnterior] = useState<{ countedCents: number } | null>(null);
  const [justificativa, setJustificativa] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/delivery/caixa/saldo-anterior").then((r) => r.json()).then(setAnterior);
    fetch("/api/delivery/motoboys").then((r) => r.json()).then((l: Motoboy[]) => setMotoboys(l.filter((m) => m.active)));
  }, []);

  function alternar(id: string) {
    setEscolhidos((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function abrir(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return; // proteção contra clique duplo
    setEnviando(true);
    setErro(null);
    const res = await fetch("/api/delivery/expediente", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ openedByName: atendente.trim(), openingCash: valor, evidenceId: fotoId, motoboyIds: Array.from(escolhidos), notes: obs, divergenceNote: justificativa }),
    });
    if (res.ok) {
      // Abrir o caixa fecha a agenda do dia seguinte: o atendente já segue para enviar a lista à Amanda e ao Aurelio.
      const aberto = await res.json().catch(() => null);
      router.push(aberto?.agendaFechada ? "/delivery/encomendas-amanha" : "/delivery");
      router.refresh();
      return;
    }
    setEnviando(false);
    setErro((await res.json().catch(() => null))?.message ?? "Não foi possível abrir o expediente.");
  }

  const digitado = parseBRL(valor);
  const diverge = anterior !== null && digitado !== null && digitado !== anterior.countedCents;

  return (
    <div className="space-y-4">
    <PendenciasAviso destaque />
    <EncomendasAviso destaque />
    <form onSubmit={abrir} className="card space-y-4">
      <h1 className="font-display text-xl font-semibold text-vinho-500">Abrir expediente</h1>

      <div>
        <label className="field-label" htmlFor="atendente">Nome do atendente que está abrindo o caixa (obrigatório)</label>
        <input id="atendente" className="field-input" value={atendente} onChange={(e) => setAtendente(e.target.value)} maxLength={80} autoComplete="off" placeholder="Escreva o seu nome" required />
        <p className="mt-1 text-xs text-carvao-500">Fica registrado no expediente.</p>
      </div>

      <div>
        <label className="field-label" htmlFor="valor">Dinheiro no caixa agora (R$)</label>
        <input id="valor" className="field-input" inputMode="decimal" placeholder="Ex: 100,00" value={valor} onChange={(e) => setValor(e.target.value)} required />
        <p className="mt-1 text-xs text-carvao-500">Conte o dinheiro e digite o valor — a foto não substitui a contagem.</p>
        {anterior && (
          <p className="mt-1 text-xs text-carvao-700">Último fechamento de caixa: {formatBRL(anterior.countedCents)}</p>
        )}
      </div>
      {diverge && (
        <div>
          <label className="field-label" htmlFor="just">
            Valor diferente do último fechamento ({formatBRL(digitado! - anterior!.countedCents)}). Informe o motivo
          </label>
          <textarea id="just" className="field-input" rows={2} value={justificativa} onChange={(e) => setJustificativa(e.target.value)} />
        </div>
      )}

      <PhotoCapture kind="CAIXA_ABERTURA" label="Foto do dinheiro do caixa (obrigatória)" onChange={setFotoId} />

      <div>
        <p className="field-label">Motoboys de hoje</p>
        {motoboys.length === 0 && <p className="text-sm text-carvao-500">Nenhum motoboy ativo cadastrado. Cadastre em Motoboys.</p>}
        <div className="space-y-1">
          {motoboys.map((m) => (
            <label key={m.id} className="flex items-center gap-2 text-sm text-carvao-700">
              <input type="checkbox" className="h-4 w-4 accent-vinho-500" checked={escolhidos.has(m.id)} onChange={() => alternar(m.id)} />
              {m.nickname || m.fullName} <span className="text-xs text-carvao-300">{m.modality === "EXTRA" ? "extra" : "fixo"}</span>
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-carvao-500">Dá pra acrescentar mais motoboys durante o dia.</p>
      </div>

      <div>
        <label className="field-label" htmlFor="obs">Observações (opcional)</label>
        <textarea id="obs" className="field-input" rows={2} value={obs} onChange={(e) => setObs(e.target.value)} />
      </div>

      {erro && (
        <div className="space-y-1">
          <p className="text-sm text-vinho-500">{erro}</p>
          {/já foi aberto/i.test(erro) && (
            <p className="text-xs text-carvao-700">
              O dia de hoje já existe. Para continuar de onde parou, vá ao <a href="/delivery" className="font-semibold underline">Painel</a>. Se era só teste e você quer começar do zero, no Painel a Administração usa <b>“Apagar esse dia (só teste)”</b> (ou “Reabrir esse dia”).
            </p>
          )}
        </div>
      )}

      <button type="submit" disabled={enviando || !fotoId || !valor.trim() || atendente.trim().length < 2 || (diverge && justificativa.trim().length < 5)} className="btn-primary w-full">
        {enviando ? "Abrindo…" : "Abrir expediente"}
      </button>
      {!fotoId && <p className="text-center text-xs text-carvao-500">Envie a foto do caixa pra liberar o botão.</p>}
    </form>
    </div>
  );
}
