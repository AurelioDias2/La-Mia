"use client";

import type { ReactNode } from "react";

export const COR_SITUACAO: Record<string, string> = {
  SEM_ESTOQUE: "bg-red-100 text-red-800", CRITICO: "bg-orange-100 text-orange-800", BAIXO: "bg-amber-100 text-amber-800",
  NORMAL: "bg-green-100 text-green-800", EXCESSIVO: "bg-sky-100 text-sky-800", SEM_MINIMO: "bg-zinc-100 text-zinc-700",
};
export const ROTULO_SITUACAO: Record<string, string> = { SEM_ESTOQUE: "Sem estoque", CRITICO: "Crítico", BAIXO: "Baixo", NORMAL: "Normal", EXCESSIVO: "Excessivo", SEM_MINIMO: "Mínimo não definido" };
export const ROTULO_PENDENCIA: Record<string, string> = { SEM_MINIMO: "Sem estoque mínimo", SEM_LOTE: "Saldo sem lote", SEM_VALIDADE: "Lote sem validade" };

export function Selo({ cor, children }: { cor: string; children: ReactNode }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${cor}`}>{children}</span>;
}
export const SeloSituacao = ({ s }: { s: string | null }) => (s ? <Selo cor={COR_SITUACAO[s] ?? "bg-zinc-100 text-zinc-700"}>{ROTULO_SITUACAO[s] ?? s}</Selo> : null);

export function Titulo({ children, acao }: { children: ReactNode; acao?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h1 className="text-xl font-semibold text-[#18181B] sm:text-2xl">{children}</h1>
      {acao}
    </div>
  );
}

export const Vazio = ({ children }: { children: ReactNode }) => <p className="rounded-xl border border-dashed border-[#E4E4E7] bg-white p-6 text-center text-sm text-[#71717A]">{children}</p>;
export const Erro = ({ children }: { children: ReactNode }) => (children ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{children}</p> : null);
export const Aviso = ({ children }: { children: ReactNode }) => <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{children}</p>;

/** Foto → base64 (sem o prefixo data:), pra mandar em JSON. */
export function lerArquivoBase64(f: File): Promise<{ base64: string; mime: string }> {
  return new Promise((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok({ base64: String(r.result).split(",")[1] ?? "", mime: f.type });
    r.onerror = () => falha(new Error("Não consegui ler a foto."));
    r.readAsDataURL(f);
  });
}
