"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ItemForm, itemVazio } from "@/components/estoque/ItemForm";
import { api } from "@/components/estoque/util";

function Conteudo() {
  const router = useRouter();
  const codigo = useSearchParams().get("codigo") ?? undefined;
  const [fornecedores, setF] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { void api<{ fornecedores: { id: string; name: string }[] }>("fornecedores").then((r) => r.ok && setF(r.data.fornecedores)); }, []);
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold text-vinho-500">Novo item</h1>
      {codigo && !/[A-Za-zÀ-ÿ]{2,}/.test(codigo) && <p className="card text-sm">O código <span className="font-mono font-semibold">{codigo}</span> ainda não existe. Preencha os dados abaixo para cadastrar.</p>}
      <ItemForm inicial={itemVazio(codigo)} fornecedores={fornecedores} onSalvo={(id) => router.push(`/estoque/itens/${id}`)} />
    </div>
  );
}
export default function NovoItem() { return <Suspense><Conteudo /></Suspense>; }
