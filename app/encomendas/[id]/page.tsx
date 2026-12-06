"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { DetalheEncomenda } from "@/components/enc/DetalheEncomenda";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  const novo = useSearchParams().get("novo") === "1";
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <Link href="/encomendas" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[#651D35]">← Voltar às encomendas</Link>
      <DetalheEncomenda id={id} novo={novo} />
    </div>
  );
}
