"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatBRL } from "@/lib/money";

// Identidade do workspace: branco, fundo #F7F8FA, grafite #20232B, bordô #651D35 só em ações, bordas #E5E7EB. Botões de 44 px ou mais.
export const COR = { bordo: "#651D35", grafite: "#20232B", fundo: "#F7F8FA", borda: "#E5E7EB" };

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export const R$ = (c: number | null | undefined) => (c == null ? "—" : formatBRL(c).replace(/ /g, " "));
export const brData = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join("/") : "—");
export const hora = (m: number | null | undefined) => (m == null ? "—" : `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, "0") : ""}`);
export const relogio = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const telBonito = (d: string | null) => {
  if (!d) return "—";
  const n = d.startsWith("55") ? d.slice(2) : d;
  return n.length === 11 ? `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}` : n.length === 10 ? `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}` : d;
};

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]", className)}>{children}</div>;
}

type BtnProps = { variante?: "primario" | "secundario" | "perigo" | "fantasma"; tamanho?: "normal" | "grande" } & React.ButtonHTMLAttributes<HTMLButtonElement>;
export function Btn({ variante = "secundario", tamanho = "normal", className, ...p }: BtnProps) {
  const base = "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#651D35]/40 disabled:cursor-not-allowed disabled:opacity-50";
  const v = {
    primario: "bg-[#651D35] text-white hover:bg-[#531629] active:bg-[#45121f]",
    secundario: "border border-[#E5E7EB] bg-white text-[#20232B] hover:bg-[#F7F8FA]",
    perigo: "border border-red-200 bg-white text-red-700 hover:bg-red-50",
    fantasma: "text-[#20232B] hover:bg-[#F7F8FA]",
  }[variante];
  return <button type="button" {...p} className={cx(base, v, tamanho === "grande" && "min-h-[52px] px-6 text-base", className)} />;
}

export const inputCls = "min-h-[44px] w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#20232B] placeholder:text-gray-400 focus:border-[#651D35] focus:outline-none focus:ring-2 focus:ring-[#651D35]/15";

export function Campo({ rotulo, erro, dica, children }: { rotulo: string; erro?: boolean; dica?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className={cx("mb-1 block text-xs font-semibold", erro ? "text-red-700" : "text-gray-600")}>{rotulo}{erro ? " — preencha" : ""}</span>
      {children}
      {dica && <span className="mt-1 block text-xs text-gray-500">{dica}</span>}
    </label>
  );
}

const TOM: Record<string, string> = {
  cinza: "bg-gray-100 text-gray-700", verde: "bg-emerald-50 text-emerald-800", ambar: "bg-amber-50 text-amber-800", vermelho: "bg-red-50 text-red-700", azul: "bg-sky-50 text-sky-800", bordo: "bg-[#651D35]/10 text-[#651D35]",
};
/** Selo de situação: sempre com TEXTO (nunca só cor). */
export function Selo({ tom = "cinza", children }: { tom?: keyof typeof TOM; children: ReactNode }) {
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold", TOM[tom])}>{children}</span>;
}

export const ROTULO_ATENDIMENTO: Record<string, [string, keyof typeof TOM]> = {
  RASCUNHO: ["Rascunho", "cinza"], AGUARDANDO_PAGAMENTO: ["Pré-encomenda · aguardando pagamento", "ambar"], AGUARDANDO_AUTORIZACAO: ["Aguardando autorização", "ambar"], CONFIRMADA: ["Confirmada", "verde"], CANCELADA: ["Cancelada", "vermelho"],
};
export const ROTULO_PRODUCAO: Record<string, string> = { AGUARDANDO: "Aguardando produção", EM_PRODUCAO: "Em produção", PRONTA: "Pronta" };
export const ROTULO_FINAL: Record<string, string> = { AGUARDANDO_RETIRADA: "Aguardando retirada", RETIRADA: "Retirada realizada", AGUARDANDO_ENTREGA_AUTORIZADA: "Aguardando entrega autorizada", EM_ENTREGA: "Em entrega", ENTREGUE: "Entregue" };
export const ROTULO_PAGAMENTO: Record<string, [string, keyof typeof TOM]> = {
  NAO_PAGO: ["Não pago", "cinza"], COMPROVANTE_RECEBIDO: ["Comprovante recebido", "azul"], AGUARDANDO_CONFERENCIA: ["Aguardando conferência", "azul"], PAGAMENTO_DIVERGENTE: ["Pagamento divergente", "vermelho"],
  ENTRADA_CONFIRMADA: ["Entrada confirmada", "verde"], PARCIALMENTE_PAGO: ["Parcialmente pago", "ambar"], INTEGRALMENTE_PAGO: ["Integralmente pago", "verde"],
};
export const ROTULO_REGRA: Record<string, string> = { DOMINGO: "Domingo", HORARIO: "Horário", DATA_BLOQUEADA: "Data bloqueada", ANTECEDENCIA: "Antecedência", PRECO: "Valor diferente do cardápio", ENTREGA: "Entrega", SALDO_RETIRADA: "Entregar com saldo", ESTORNO: "Estorno", OUTRA: "Outra exceção" };

export function Alerta({ tipo = "aviso", titulo, children, acoes }: { tipo?: "aviso" | "erro" | "info" | "ok"; titulo?: string; children?: ReactNode; acoes?: ReactNode }) {
  const c = { aviso: "border-amber-200 bg-amber-50 text-amber-900", erro: "border-red-200 bg-red-50 text-red-800", info: "border-sky-200 bg-sky-50 text-sky-900", ok: "border-emerald-200 bg-emerald-50 text-emerald-900" }[tipo];
  return (
    <div role="alert" className={cx("rounded-lg border p-3 text-sm", c)}>
      {titulo && <p className="font-semibold">{titulo}</p>}
      {children && <div className={titulo ? "mt-1" : ""}>{children}</div>}
      {acoes && <div className="mt-2 flex flex-wrap gap-2">{acoes}</div>}
    </div>
  );
}

export function Carregando({ texto = "Carregando…" }: { texto?: string }) {
  return <p className="py-8 text-center text-sm text-gray-500" aria-live="polite">{texto}</p>;
}
export function Vazio({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white p-8 text-center">
      <p className="font-semibold text-[#20232B]">{titulo}</p>
      {children && <div className="mt-1 text-sm text-gray-500">{children}</div>}
    </div>
  );
}

/** Copia para a área de transferência. Copiar NÃO significa que a mensagem foi enviada. */
export function BotaoCopiar({ texto, rotulo = "Copiar", onCopiado }: { texto: string; rotulo?: string; onCopiado?: () => void }) {
  const [ok, setOk] = useState(false);
  return (
    <Btn onClick={async () => { try { await navigator.clipboard.writeText(texto); setOk(true); onCopiado?.(); setTimeout(() => setOk(false), 1800); } catch { window.prompt("Copie o texto abaixo:", texto); } }}>
      {ok ? "Copiado ✓" : rotulo}
    </Btn>
  );
}

/** Painel lateral no desktop e tela inteira no celular. */
export function Painel({ aberto, onFechar, titulo, children }: { aberto: boolean; onFechar: () => void; titulo: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const f = (e: KeyboardEvent) => e.key === "Escape" && onFechar();
    window.addEventListener("keydown", f);
    ref.current?.focus();
    return () => window.removeEventListener("keydown", f);
  }, [aberto, onFechar]);
  if (!aberto) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-[#20232B]/40" onClick={onFechar}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-label={titulo} onClick={(e) => e.stopPropagation()} className="flex h-full w-full flex-col bg-[#F7F8FA] shadow-xl outline-none md:w-[560px]">
        <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-white px-4 py-3">
          <h2 className="text-base font-semibold text-[#20232B]">{titulo}</h2>
          <Btn variante="fantasma" onClick={onFechar} aria-label="Fechar">Fechar ✕</Btn>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

export async function chamar<T = any>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; dados: T; erro: string | null }> {
  try {
    const r = await fetch(url, init);
    const dados = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, dados: dados as T, erro: r.ok ? null : (dados as any)?.message ?? "Não foi possível concluir." };
  } catch {
    return { ok: false, status: 0, dados: null as T, erro: "Sem conexão. Verifique a internet e tente de novo." };
  }
}
export const postar = <T = any,>(url: string, corpo: unknown) => chamar<T>(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
export const editar = <T = any,>(url: string, corpo: unknown) => chamar<T>(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });

/** Data de hoje na loja (America/Sao_Paulo, mesmo deslocamento de Fortaleza), no formato AAAA-MM-DD. */
export const hojeIso = (mais = 0) => {
  const base = new Date(Date.now() + mais * 86400000);
  return base.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
};
export const somaDias = (iso: string, n: number) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
