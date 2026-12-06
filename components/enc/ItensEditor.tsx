"use client";

import { useEffect, useState } from "react";
import type { Catalogo, EntradaItem } from "@/lib/enc-preco";
import { Btn, Card, R$, cx, inputCls, postar } from "@/components/enc/ui";

export type Orcamento = {
  linhas: { label: string; quantity: number; unitPriceCents: number; addonCents: number; totalCents: number }[];
  totalCents: number; erros: string[]; entradaCents: number; restanteCents: number; depositPercent: number;
  violacoes: { regra: string; mensagem: string }[];
};

/** Calcula o preço no servidor (mesma regra que grava o pedido). Atualiza sozinho quando os itens mudam. */
export function useOrcamento(itens: EntradaItem[], dataIso?: string | null, horario?: number | null) {
  const [o, setO] = useState<Orcamento | null>(null);
  const chave = JSON.stringify([itens, dataIso, horario]);
  useEffect(() => {
    let vivo = true;
    if (itens.length === 0) { setO(null); return; }
    const t = setTimeout(async () => {
      const r = await postar<Orcamento>("/api/encomendas/orcamento", { itens, dataIso: dataIso || null, horario: horario ?? null });
      if (vivo && r.ok) setO(r.dados);
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);
  return o;
}

export function ItensEditor({ catalogo, itens, onChange, erroEm, podeEspecial = false }: { catalogo: Catalogo; itens: EntradaItem[]; onChange: (i: EntradaItem[]) => void; erroEm?: boolean; podeEspecial?: boolean }) {
  const set = (i: number, novo: EntradaItem) => onChange(itens.map((x, k) => (k === i ? novo : x)));
  const remover = (i: number) => onChange(itens.filter((_, k) => k !== i));
  const tamanhos = [...new Set(catalogo.precosCookao.map((p) => p.sizeCm))].sort();
  const massas = catalogo.componentes.filter((c) => c.role === "MASSA");
  const recheios = catalogo.componentes.filter((c) => c.role === "RECHEIO");
  const temMini = catalogo.saboresUnit.some((s) => s.kind === "MINI");
  const temC65 = catalogo.saboresUnit.some((s) => s.kind === "COOKIE65");

  return (
    <div className="space-y-3">
      {itens.length === 0 && <p className={cx("rounded-lg border border-dashed p-3 text-sm", erroEm ? "border-red-300 text-red-700" : "border-[#E5E7EB] text-gray-500")}>Nenhum produto ainda. Adicione abaixo.</p>}
      {itens.map((it, i) => (
        <Card key={i} className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">{it.kind === "COOKAO" ? "Cookão" : it.kind === "MINI" ? "Mini cookies de 10 g" : it.kind === "PERSONALIZADO" ? "Item personalizado" : "Cookies de 65 g"}</p>
            <Btn variante="fantasma" onClick={() => remover(i)} aria-label="Remover produto">Remover</Btn>
          </div>
          {it.kind === "COOKAO" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-gray-600">Tamanho
                <select className={cx(inputCls, "mt-1")} value={it.sizeCm} onChange={(e) => set(i, { ...it, sizeCm: Number(e.target.value) })}>
                  {tamanhos.map((t) => <option key={t} value={t}>{t} cm</option>)}
                </select>
              </label>
              <label className="block text-xs font-semibold text-gray-600">Quantidade
                <input className={cx(inputCls, "mt-1")} type="number" min={1} max={50} value={it.quantity ?? 1} onChange={(e) => set(i, { ...it, quantity: Math.max(1, Number(e.target.value) || 1) })} />
              </label>
              <label className="block text-xs font-semibold text-gray-600 sm:col-span-2">Sabor (combinações oficiais)
                <select className={cx(inputCls, "mt-1")} value={it.comboId ?? (it.massaId || it.recheioId ? "__pers" : "")} onChange={(e) => {
                  const v = e.target.value;
                  if (v === "__pers") set(i, { ...it, comboId: null, massaId: it.massaId ?? massas[0]?.id ?? null, recheioId: it.recheioId ?? recheios[0]?.id ?? null });
                  else set(i, { ...it, comboId: v || null, massaId: null, recheioId: null });
                }}>
                  <option value="">Escolha…</option>
                  {catalogo.combos.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  <option value="__pers">Personalizado (massa + recheio)…</option>
                </select>
              </label>
              {!it.comboId && (it.massaId || it.recheioId) && (
                <>
                  <label className="block text-xs font-semibold text-gray-600">Massa
                    <select className={cx(inputCls, "mt-1")} value={it.massaId ?? ""} onChange={(e) => set(i, { ...it, massaId: e.target.value })}>{massas.map((m) => <option key={m.id} value={m.id}>{m.name}{m.category === "ESPECIAL" ? " (especial)" : ""}</option>)}</select>
                  </label>
                  <label className="block text-xs font-semibold text-gray-600">Recheio
                    <select className={cx(inputCls, "mt-1")} value={it.recheioId ?? ""} onChange={(e) => set(i, { ...it, recheioId: e.target.value })}>{recheios.map((m) => <option key={m.id} value={m.id}>{m.name}{m.category === "ESPECIAL" ? " (especial)" : ""}</option>)}</select>
                  </label>
                </>
              )}
              <label className="flex min-h-[44px] items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" className="h-5 w-5 accent-[#651D35]" checked={it.fruits === true} onChange={(e) => set(i, { ...it, fruits: e.target.checked })} />
                Decoração com frutas: <b>{it.fruits ? "Sim" : "Não"}</b> <span className="text-gray-500">(+ {R$(catalogo.fruitAddonCents)})</span>
              </label>
            </div>
          ) : it.kind === "PERSONALIZADO" ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-xs font-semibold text-gray-600 sm:col-span-3">Descrição (ex.: cookies sem recheio, cookie da loja parceira)
                <input className={cx(inputCls, "mt-1 font-normal")} value={it.descricao} onChange={(e) => set(i, { ...it, descricao: e.target.value })} maxLength={160} />
              </label>
              <label className="block text-xs font-semibold text-gray-600">Quantidade
                <input className={cx(inputCls, "mt-1 font-normal")} type="number" min={1} value={it.quantity} onChange={(e) => set(i, { ...it, quantity: Math.max(1, Number(e.target.value) || 1) })} />
              </label>
              <label className="block text-xs font-semibold text-gray-600">Valor de cada (R$, pode ser 0)
                <input className={cx(inputCls, "mt-1 font-normal")} inputMode="decimal" defaultValue={(it.unitPriceCents / 100).toFixed(2).replace(".", ",")} onBlur={(e) => { const n = Number(e.target.value.replace(/\./g, "").replace(",", ".")); set(i, { ...it, unitPriceCents: Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0 }); }} />
              </label>
              <p className="self-end text-sm text-gray-600">Total: <b>{R$(it.quantity * it.unitPriceCents)}</b></p>
            </div>
          ) : (
            <div className="space-y-2">
              {it.sabores.map((s, k) => (
                <div key={k} className="flex gap-2">
                  <select className={cx(inputCls, "flex-1")} value={s.saborId} onChange={(e) => set(i, { ...it, sabores: it.sabores.map((x, j) => (j === k ? { ...x, saborId: e.target.value } : x)) })}>
                    <option value="">Sabor…</option>
                    {catalogo.saboresUnit.filter((x) => x.kind === it.kind).map((x) => <option key={x.id} value={x.id}>{x.name} — {R$(x.unitPriceCents)}</option>)}
                  </select>
                  <input className={cx(inputCls, "w-24")} type="number" min={0} aria-label="Quantidade" value={s.quantity} onChange={(e) => set(i, { ...it, sabores: it.sabores.map((x, j) => (j === k ? { ...x, quantity: Math.max(0, Number(e.target.value) || 0) } : x)) })} />
                  <Btn variante="fantasma" aria-label="Remover sabor" onClick={() => set(i, { ...it, sabores: it.sabores.filter((_, j) => j !== k) })}>✕</Btn>
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-2">
                <Btn onClick={() => set(i, { ...it, sabores: [...it.sabores, { saborId: "", quantity: 10 }] })}>+ Sabor</Btn>
                <label className="flex items-center gap-2 text-xs text-gray-600">Total pedido pelo cliente (conferência)
                  <input className={cx(inputCls, "w-24")} type="number" min={0} value={it.quantidadeTotalInformada ?? ""} placeholder="—" onChange={(e) => set(i, { ...it, quantidadeTotalInformada: e.target.value ? Number(e.target.value) : null })} />
                </label>
              </div>
              <p className="text-xs text-gray-500">Soma dos sabores: <b>{it.sabores.reduce((a, s) => a + s.quantity, 0)}</b> unidades (mínimo de 30 no total e 10 por sabor).</p>
            </div>
          )}
        </Card>
      ))}
      <div className="flex flex-wrap gap-2">
        {catalogo.precosCookao.length > 0 && <Btn onClick={() => onChange([...itens, { kind: "COOKAO", sizeCm: tamanhos[0] ?? 20, comboId: null, massaId: null, recheioId: null, fruits: false, quantity: 1 }])}>+ Cookão</Btn>}
        {temMini && <Btn onClick={() => onChange([...itens, { kind: "MINI", sabores: [{ saborId: "", quantity: 10 }, { saborId: "", quantity: 10 }, { saborId: "", quantity: 10 }] }])}>+ Mini cookies 10 g</Btn>}
        {podeEspecial && <Btn onClick={() => onChange([...itens, { kind: "PERSONALIZADO", descricao: "", quantity: 1, unitPriceCents: 0 }])}>+ Item personalizado</Btn>}
        {temC65 && <Btn onClick={() => onChange([...itens, { kind: "COOKIE65", sabores: [{ saborId: "", quantity: 10 }, { saborId: "", quantity: 10 }, { saborId: "", quantity: 10 }] }])}>+ Cookies 65 g</Btn>}
      </div>
    </div>
  );
}

export function ResumoOrcamento({ o }: { o: Orcamento | null }) {
  if (!o) return <p className="text-sm text-gray-500">Adicione os produtos para ver o valor.</p>;
  return (
    <div className="space-y-2">
      {o.linhas.map((l, i) => (
        <div key={i} className="flex justify-between gap-3 text-sm"><span>{l.quantity > 1 || l.addonCents ? `${l.quantity} × ` : ""}{l.label}</span><span className="whitespace-nowrap font-medium">{R$(l.totalCents)}</span></div>
      ))}
      <div className="border-t border-[#E5E7EB] pt-2">
        <div className="flex justify-between text-base font-semibold"><span>Total</span><span>{R$(o.totalCents)}</span></div>
        <div className="flex justify-between text-sm text-gray-600"><span>Entrada de {o.depositPercent}%</span><span>{R$(o.entradaCents)}</span></div>
        <div className="flex justify-between text-sm text-gray-600"><span>Valor restante</span><span>{R$(o.restanteCents)}</span></div>
      </div>
      {o.erros.length > 0 && <ul className="list-disc space-y-1 rounded-lg bg-red-50 p-3 pl-6 text-sm text-red-800">{o.erros.map((e, i) => <li key={i}>{e}</li>)}</ul>}
    </div>
  );
}
