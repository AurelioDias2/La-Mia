"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alerta, Card, Carregando, Selo, Vazio, brData, chamar } from "@/components/enc/ui";

type Pend = { chave: string; tipo: string; prioridade: "ALTA" | "MEDIA" | "BAIXA"; titulo: string; detalhe: string; href: string; data: string | null; atendente: string | null };
const TOM = { ALTA: "vermelho", MEDIA: "ambar", BAIXA: "cinza" } as const;
const ROT = { ALTA: "Urgente", MEDIA: "Atenção", BAIXA: "Para conferir" } as const;

export function Pendencias() {
  const [itens, setItens] = useState<Pend[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const carregar = useCallback(async () => {
    const r = await chamar("/api/encomendas/pendencias");
    if (!r.ok) return setErro(r.erro);
    setErro(null); setItens(r.dados.itens);
  }, []);
  useEffect(() => { carregar(); const t = setInterval(carregar, 60000); return () => clearInterval(t); }, [carregar]);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold">Pendências das encomendas</h1>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {itens === null ? <Carregando /> : itens.length === 0 ? <Vazio titulo="Nenhuma pendência de encomenda">Tudo em dia: sem comprovante parado, sem entrada atrasada e sem encomenda de hoje ou amanhã sem confirmar.</Vazio> : (
        <div className="space-y-2">
          {itens.map((p) => (
            <Link key={p.chave} href={p.href} className="block">
              <Card className="space-y-1 transition hover:border-[#651D35]/40">
                <div className="flex flex-wrap items-center gap-2"><Selo tom={TOM[p.prioridade]}>{ROT[p.prioridade]}</Selo>{p.data && <span className="text-xs text-gray-500">{brData(p.data)}</span>}{p.atendente && <span className="ml-auto text-xs text-gray-500">Atendimento: {p.atendente}</span>}</div>
                <p className="font-semibold">{p.titulo}</p>
                <p className="text-sm text-gray-600">{p.detalhe}</p>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
