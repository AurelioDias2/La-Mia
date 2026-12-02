"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatBRL } from "@/lib/money";

/** Faixa de aviso: tem motoboy devendo dinheiro, maquininha, comanda ou fechamento (fica até ser resolvido). */
export function PendenciasAviso({ destaque = false }: { destaque?: boolean }) {
  const [d, setD] = useState<{ total: number; devidoCents: number; porMotoboy: { nome: string }[] } | null>(null);
  useEffect(() => {
    fetch("/api/delivery/pendencias").then((r) => (r.ok ? r.json() : null)).then(setD).catch(() => setD(null));
  }, []);
  if (!d || d.total === 0) return null;
  return (
    <Link href="/delivery/pendencias" className={`block rounded-2xl border p-4 ${destaque ? "border-vinho-500 bg-vinho-50" : "border-crosta-300 bg-crosta-50"}`}>
      <p className="font-display text-base font-semibold text-vinho-500">⚠ Cobrar motoboy: {d.total} pendência{d.total === 1 ? "" : "s"} em aberto</p>
      <p className="text-sm text-carvao-700">
        {d.porMotoboy.map((g) => g.nome).join(", ")}
        {d.devidoCents > 0 && <> — {formatBRL(d.devidoCents)} em dinheiro</>}
      </p>
      <p className="mt-1 text-xs font-semibold text-vinho-500">Ver e cobrar →</p>
    </Link>
  );
}
