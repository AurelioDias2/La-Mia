"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Catalogo, EntradaItem } from "@/lib/enc-preco";
import { Alerta, BotaoCopiar, Btn, Card, Carregando, R$, chamar, cx } from "@/components/enc/ui";
import { ItensEditor, ResumoOrcamento, useOrcamento } from "@/components/enc/ItensEditor";

type Dados = { catalogo: Catalogo; janela: string; produtos: { slug: string; name: string; kind: string; description: string | null; minUnits: number; minPerFlavor: number }[]; formularios: { cookao: string; unitarios: string }; nivel: string; regras: { depositPercent: number } };

export function Cardapio() {
  const router = useRouter();
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [itens, setItens] = useState<EntradaItem[]>([]);
  const [aba, setAba] = useState<"cardapio" | "calculadora" | "formularios">("cardapio");
  const orc = useOrcamento(itens);

  useEffect(() => { chamar("/api/encomendas/catalogo").then((r) => (r.ok ? setD(r.dados) : setErro(r.erro))); }, []);
  if (!d) return erro ? <Alerta tipo="erro">{erro}</Alerta> : <Carregando />;
  const cat = d.catalogo;
  const nomeCombo = (id: string) => cat.combos.find((c) => c.id === id)?.name ?? "";

  const textoOrcamento = orc && orc.totalCents > 0 && orc.erros.length === 0
    ? `Olá! Segue o orçamento da sua encomenda 🍪\n\n${orc.linhas.map((l) => `• ${l.quantity > 1 || l.addonCents ? `${l.quantity} × ` : ""}${l.label}: ${R$(l.totalCents)}`).join("\n")}\n\nTotal: ${R$(orc.totalCents)}\nEntrada de ${orc.depositPercent}% para garantir a data: ${R$(orc.entradaCents)}\nRestante na retirada: ${R$(orc.restanteCents)}\n\nRetiradas: ${d.janela}.`
    : null;

  function paraPreEncomenda() {
    sessionStorage.setItem("enc:itens-rascunho", JSON.stringify(itens));
    router.push("/encomendas/nova");
  }

  const cookaoPorCat = (c: string) => cat.precosCookao.filter((p) => p.category === c).sort((a, b) => a.sizeCm - b.sizeCm);
  const mini = cat.saboresUnit.filter((s) => s.kind === "MINI");
  const c65 = cat.saboresUnit.filter((s) => s.kind === "COOKIE65");

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold">Cardápio e orçamento</h1>
      <div className="flex gap-1 overflow-x-auto border-b border-[#E5E7EB]" role="tablist">
        {([["cardapio", "Cardápio"], ["calculadora", "Calculadora"], ["formularios", "Formulários para o cliente"]] as const).map(([k, r]) => (
          <button key={k} role="tab" aria-selected={aba === k} onClick={() => setAba(k)} className={cx("min-h-[44px] whitespace-nowrap border-b-2 px-4 text-sm font-semibold", aba === k ? "border-[#651D35] text-[#651D35]" : "border-transparent text-gray-600")}>{r}</button>
        ))}
      </div>

      {aba === "cardapio" && (
        <div className="space-y-4">
          <Alerta tipo="info">Os preços e sabores abaixo vêm do cardápio oficial cadastrado no sistema. {d.nivel === "ADMIN" ? <Link className="font-semibold underline" href="/encomendas/admin?aba=cardapio">Editar cardápio</Link> : "Só a Administração altera."} Mudanças de preço nunca alteram encomendas já cadastradas.</Alerta>
          <Card className="space-y-3">
            <h2 className="font-semibold">Cookão</h2>
            {(["TRADICIONAL", "ESPECIAL"] as const).map((c) => (
              <div key={c}>
                <p className="text-sm font-semibold">{c === "TRADICIONAL" ? "Tradicional" : "Especial"}</p>
                <ul className="text-sm text-gray-700">{cookaoPorCat(c).map((p) => <li key={p.sizeCm}>{p.sizeCm} cm — {R$(p.priceCents)} <span className="text-xs text-gray-500">({p.weightLabel}, {p.slicesLabel})</span></li>)}</ul>
              </div>
            ))}
            <p className="text-sm text-gray-600">Frutas (opcional): + {R$(cat.fruitAddonCents)}. Cobrado apenas quando o cliente pede.</p>
            <p className="text-sm font-semibold">Combinações oficiais</p>
            <ul className="grid gap-1 text-sm text-gray-700 sm:grid-cols-2">{cat.combos.map((c) => <li key={c.id}>{c.name}</li>)}</ul>
            <p className="text-xs text-gray-500">Também é possível montar outra combinação de massa + recheio; o preço segue a categoria mais cara.</p>
          </Card>
          <Card className="space-y-2"><h2 className="font-semibold">Mini cookies de 10 g</h2><p className="text-xs text-gray-500">Mínimo de {mini[0]?.minUnits ?? 30} no total e {mini[0]?.minPerFlavor ?? 10} por sabor.</p><ul className="text-sm text-gray-700">{mini.map((s) => <li key={s.id}>{s.name} — {R$(s.unitPriceCents)} cada</li>)}</ul></Card>
          <Card className="space-y-2"><h2 className="font-semibold">Cookies de 65 g</h2><p className="text-xs text-gray-500">Mínimo de {c65[0]?.minUnits ?? 30} no total e {c65[0]?.minPerFlavor ?? 10} por sabor.</p><ul className="grid gap-1 text-sm text-gray-700 sm:grid-cols-2">{c65.map((s) => <li key={s.id}>{s.name} — {R$(s.unitPriceCents)} cada</li>)}</ul></Card>
          <Card><h2 className="font-semibold">Regras</h2><ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-gray-700"><li>Entrada de {d.regras.depositPercent}% para confirmar a data.</li><li>Retiradas: {d.janela}.</li><li>Não há retirada aos domingos.</li></ul></Card>
        </div>
      )}

      {aba === "calculadora" && (
        <div className="space-y-4">
          <p className="text-sm text-gray-600">Monte o pedido para passar o valor ao cliente. Nada é gravado aqui.</p>
          <ItensEditor catalogo={cat} itens={itens} onChange={setItens} />
          <Card className="space-y-3"><h2 className="font-semibold">Orçamento</h2><ResumoOrcamento o={orc} />
            <div className="flex flex-wrap gap-2">
              {textoOrcamento && <BotaoCopiar texto={textoOrcamento} rotulo="Copiar orçamento para o cliente" />}
              <Btn variante="primario" disabled={itens.length === 0} onClick={paraPreEncomenda}>Transformar em pré-encomenda</Btn>
            </div>
          </Card>
        </div>
      )}

      {aba === "formularios" && (
        <div className="space-y-4">
          <p className="text-sm text-gray-600">Copie e envie ao cliente. Quando ele responder, cole a resposta em “Nova encomenda”.</p>
          {([["Cookão", d.formularios.cookao], ["Mini cookies e cookies de 65 g", d.formularios.unitarios]] as const).map(([t, f]) => (
            <Card key={t} className="space-y-2"><h2 className="font-semibold">{t}</h2><pre className="whitespace-pre-wrap break-words rounded-lg bg-[#F7F8FA] p-3 font-sans text-sm">{f}</pre><BotaoCopiar texto={f} rotulo="Copiar formulário" /></Card>
          ))}
        </div>
      )}
    </div>
  );
}
