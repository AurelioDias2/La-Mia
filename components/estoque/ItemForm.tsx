"use client";

import Link from "next/link";
import { useState } from "react";
import { Escaner } from "@/components/estoque/Escaner";
import { api, TIPOS, UNIDADES } from "@/components/estoque/util";
import { useNivel } from "@/components/estoque/NivelContext";

export type ItemInicial = {
  id?: string; name: string; type: string; unit: string; category: string; aliases: string; codigos: string[]; cost: string; min: string; target: string; safety: string;
  controlled: boolean; trackLots: boolean; active: boolean; supplierId: string; packagings: { name: string; quantity: string }[];
  subcategory?: string; brand?: string; description?: string; notes?: string; storageCondition?: string; shelfLife?: string; max?: string; critical?: string; leadTime?: string;
};
/** Texto da busca que parece nome (tem letras) vira o NOME do item; só número/código de barras vira código. */
export const itemVazio = (codigo?: string): ItemInicial => {
  const ehNome = !!codigo && /[A-Za-zÀ-ÿ]{2,}/.test(codigo);
  return { ...itemBase(), name: ehNome ? codigo! : "", codigos: codigo && !ehNome ? [codigo] : [] };
};
const itemBase = (): ItemInicial => ({ name: "", type: "INGREDIENTE", unit: "KG", category: "", aliases: "", codigos: [], cost: "", min: "", target: "", safety: "", controlled: true, trackLots: false, active: true, supplierId: "", packagings: [] });

/** Cadastro e edição de item. Custo, mínimo, alvo e lote só aparecem pro Gestor (o servidor também recusa de quem não pode). */
export function ItemForm({ inicial, fornecedores, unidadeTravada = false, onSalvo }: { inicial: ItemInicial; fornecedores: { id: string; name: string }[]; unidadeTravada?: boolean; onSalvo: (id: string) => void }) {
  const { gestor } = useNivel();
  const editando = !!inicial.id;
  const [f, setF] = useState<ItemInicial>(inicial);
  const [novoCodigo, setNovoCodigo] = useState("");
  const [scan, setScan] = useState(false);
  const [foto, setFoto] = useState<File | null>(null);
  const [sIni, setSIni] = useState({ qtd: "", lote: "", validade: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [existente, setExistente] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [parecido, setParecido] = useState(false);
  const up = (p: Partial<ItemInicial>) => setF((x) => ({ ...x, ...p }));

  async function salvar(permitirNomeIgual = false) {
    setMsg(null); setExistente(null); setParecido(false); setSalvando(true);
    const base = {
      name: f.name, type: f.type, unit: f.unit, category: f.category || null,
      aliases: f.aliases.split(",").map((a) => a.trim()).filter(Boolean),
      packagings: f.packagings.filter((p) => p.name.trim() && p.quantity.trim()),
      subcategory: f.subcategory || null, brand: f.brand || null, description: f.description || null, notes: f.notes || null, storageCondition: f.storageCondition || null,
      ...(gestor ? {
        costCents: f.cost || null, minQty: f.min || null, targetQty: f.target || null, safetyQty: f.safety || null, trackLots: f.trackLots, controlled: f.controlled, supplierId: f.supplierId || null,
        maxQty: f.max || null, criticalQty: f.critical || null, leadTimeDays: f.leadTime ? Number(f.leadTime) : null, shelfLifeAfterOpeningDays: f.shelfLife ? Number(f.shelfLife) : null,
      } : {}),
    };
    const r = editando
      ? await api(`itens/${f.id}`, { method: "PATCH", corpo: { ...base, unit: unidadeTravada ? undefined : f.unit, active: f.active } })
      : await api<{ id: string }>("itens", { corpo: { ...base, codigos: f.codigos.map((c) => ({ code: c })), permitirNomeIgual, saldoInicial: sIni.qtd.trim() ? { quantity: sIni.qtd, lotCode: sIni.lote || null, expiresAt: sIni.validade || null } : null } });
    if (!r.ok) {
      setSalvando(false);
      setMsg(r.message);
      const d = r.data as { itemId?: string; error?: string } | null;
      if (d?.itemId) setExistente(d.itemId);
      if (d?.error === "ITEM_PARECIDO") setParecido(true);
      return;
    }
    const id = editando ? f.id! : (r.data as { id: string }).id;
    if (foto) { const form = new FormData(); form.append("foto", foto); const rf = await api(`itens/${id}/foto`, { form }); if (!rf.ok) { setSalvando(false); setMsg(`Item salvo, mas a foto falhou: ${rf.message}`); return; } }
    setSalvando(false);
    onSalvo(id);
  }

  const campoCodigos = !editando && (
    <div className="space-y-3">
      <p className="field-label">Códigos de barras</p>
      <p className="text-xs text-carvao-500">Sem código de barras? Tudo bem: o sistema cria um código interno (LM-…) para você imprimir a etiqueta.</p>
      {f.codigos.map((c) => (
        <div key={c} className="flex items-center justify-between rounded-xl border border-carvao-100 px-3 py-2 text-sm"><span className="font-mono">{c}</span><button type="button" className="text-xs font-semibold text-red-700" onClick={() => up({ codigos: f.codigos.filter((x) => x !== c) })}>remover</button></div>
      ))}
      <div className="flex gap-2">
        <input className="field-input flex-1 font-mono" inputMode="numeric" placeholder="Digite ou escaneie" value={novoCodigo} onChange={(e) => setNovoCodigo(e.target.value)} />
        <button type="button" className="btn-secondary px-3" onClick={() => setScan(true)}>📷</button>
        <button type="button" className="btn-secondary px-3" onClick={() => { const c = novoCodigo.trim(); if (c && !f.codigos.includes(c)) up({ codigos: [...f.codigos, c] }); setNovoCodigo(""); }}>Adicionar</button>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      {/* O essencial: nome, medida, quanto tem agora e quando avisar. O resto fica em “Mais opções”. */}
      <div className="card space-y-3">
        <label className="block"><span className="field-label">Nome do item</span><input className="field-input" value={f.name} onChange={(e) => up({ name: e.target.value })} placeholder="Ex.: Farinha de trigo" /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="field-label">Unidade de estoque</span>
            <select className="field-input" value={f.unit} disabled={unidadeTravada} onChange={(e) => up({ unit: e.target.value })}>{Object.entries(UNIDADES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="block"><span className="field-label">Tipo</span>
            <select className="field-input" value={f.type} onChange={(e) => up({ type: e.target.value })}>{Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </div>
        {unidadeTravada && <p className="text-xs text-carvao-500">A unidade não muda depois que o item tem movimentos. Use “apresentação de compra” (ex.: saco 25 kg) para comprar em outra medida.</p>}
        {!editando && (
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="field-label">Quanto tem agora ({UNIDADES[f.unit]})</span><input className="field-input" inputMode="decimal" placeholder="Ex.: 120" value={sIni.qtd} onChange={(e) => setSIni({ ...sIni, qtd: e.target.value })} /></label>
            <label className="block"><span className="field-label">Validade (opcional)</span><input type="date" className="field-input" value={sIni.validade} onChange={(e) => setSIni({ ...sIni, validade: e.target.value })} /></label>
          </div>
        )}
        {gestor && (
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="field-label">Avisar quando tiver menos de ({UNIDADES[f.unit]})</span><input className="field-input" inputMode="decimal" placeholder="Estoque mínimo" value={f.min} onChange={(e) => up({ min: e.target.value })} /></label>
            <label className="block"><span className="field-label">Custo por {UNIDADES[f.unit]} (R$)</span><input className="field-input" inputMode="decimal" value={f.cost} onChange={(e) => up({ cost: e.target.value })} /></label>
          </div>
        )}
        {!editando && <p className="text-xs text-carvao-500">O que você informar em “Quanto tem agora” vira a primeira entrada no histórico, com seu nome e a hora.</p>}
      </div>

      <details className="card space-y-3" open={!!f.codigos.length || !!msg}>
        <summary className="cursor-pointer text-sm font-semibold text-vinho-500">Mais opções (código de barras, foto, lote, fornecedor…)</summary>
        <div className="mt-3 space-y-4">
          {campoCodigos}
          <label className="block"><span className="field-label">Categoria (opcional)</span><input className="field-input" value={f.category} onChange={(e) => up({ category: e.target.value })} placeholder="Ex.: Secos, Laticínios, Embalagens" /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="field-label">Subcategoria</span><input className="field-input" value={f.subcategory ?? ""} onChange={(e) => up({ subcategory: e.target.value })} /></label>
            <label className="block"><span className="field-label">Marca</span><input className="field-input" value={f.brand ?? ""} onChange={(e) => up({ brand: e.target.value })} /></label>
          </div>
          <label className="block"><span className="field-label">Descrição</span><input className="field-input" value={f.description ?? ""} onChange={(e) => up({ description: e.target.value })} /></label>
          <label className="block"><span className="field-label">Condição de armazenamento</span><input className="field-input" value={f.storageCondition ?? ""} onChange={(e) => up({ storageCondition: e.target.value })} placeholder="Ex.: refrigerado de 2 a 8 °C; lugar seco" /></label>
          <label className="block"><span className="field-label">Observações</span><input className="field-input" value={f.notes ?? ""} onChange={(e) => up({ notes: e.target.value })} /></label>
          <label className="block"><span className="field-label">Outros nomes / apelidos (separe por vírgula)</span><input className="field-input" value={f.aliases} onChange={(e) => up({ aliases: e.target.value })} placeholder="Ex.: trigo, farinha branca" /></label>
          <label className="block"><span className="field-label">Foto do item (opcional)</span>
            <input type="file" accept="image/*" capture="environment" className="block w-full text-sm" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} /></label>
          {foto && <p className="text-xs text-carvao-500">Foto escolhida: {foto.name}</p>}

          <div className="space-y-2">
            <p className="field-label">Apresentações de compra</p>
            <p className="text-xs text-carvao-500">Como você compra: “saco 25 kg”, “caixa com 12”. Digite só o número (ex.: 25).</p>
            {f.packagings.map((p, i) => (
              <div key={i} className="grid grid-cols-[1fr_7rem_auto] gap-2">
                <input className="field-input" placeholder="Ex.: saco 25 kg" value={p.name} onChange={(e) => up({ packagings: f.packagings.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <input className="field-input" inputMode="decimal" placeholder={`em ${UNIDADES[f.unit]}`} value={p.quantity} onChange={(e) => up({ packagings: f.packagings.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)) })} />
                <button type="button" className="px-2 text-sm font-semibold text-red-700" onClick={() => up({ packagings: f.packagings.filter((_, j) => j !== i) })}>✕</button>
              </div>
            ))}
            <button type="button" className="btn-secondary text-sm" onClick={() => up({ packagings: [...f.packagings, { name: "", quantity: "" }] })}>+ Adicionar apresentação</button>
          </div>

          {!editando && <label className="block"><span className="field-label">Lote (opcional)</span><input className="field-input" value={sIni.lote} onChange={(e) => setSIni({ ...sIni, lote: e.target.value })} /></label>}

          {gestor && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <label className="block"><span className="field-label">Estoque-alvo ({UNIDADES[f.unit]})</span><input className="field-input" inputMode="decimal" value={f.target} onChange={(e) => up({ target: e.target.value })} /></label>
                <label className="block"><span className="field-label">Margem de segurança ({UNIDADES[f.unit]})</span><input className="field-input" inputMode="decimal" value={f.safety} onChange={(e) => up({ safety: e.target.value })} /></label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block"><span className="field-label">Estoque máximo ({UNIDADES[f.unit]})</span><input className="field-input" inputMode="decimal" value={f.max ?? ""} onChange={(e) => up({ max: e.target.value })} /></label>
                <label className="block"><span className="field-label">Estoque crítico ({UNIDADES[f.unit]})</span><input className="field-input" inputMode="decimal" value={f.critical ?? ""} onChange={(e) => up({ critical: e.target.value })} /></label>
                <label className="block"><span className="field-label">Prazo de entrega (dias)</span><input className="field-input" inputMode="numeric" value={f.leadTime ?? ""} onChange={(e) => up({ leadTime: e.target.value })} /></label>
                <label className="block"><span className="field-label">Validade depois de aberto (dias)</span><input className="field-input" inputMode="numeric" value={f.shelfLife ?? ""} onChange={(e) => up({ shelfLife: e.target.value })} /></label>
              </div>
              <label className="block"><span className="field-label">Fornecedor preferido</span>
                <select className="field-input" value={f.supplierId} onChange={(e) => up({ supplierId: e.target.value })}><option value="">—</option>{fornecedores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.trackLots} onChange={(e) => up({ trackLots: e.target.checked })} /> Controlar lote e validade (obrigatórios na entrada)</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!f.controlled} onChange={(e) => up({ controlled: !e.target.checked })} /> Não controlar saldo (ex.: água) — entra em receitas, mas não tem estoque</label>
              {editando && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => up({ active: e.target.checked })} /> Item ativo</label>}
            </div>
          )}
        </div>
      </details>

      {msg && (
        <div className="card border-red-200 bg-red-50 text-sm text-red-800">
          {msg} {existente && <Link href={`/estoque/itens/${existente}`} className="font-semibold underline">Abrir a ficha desse item</Link>}
          {parecido && <button type="button" className="mt-2 block font-semibold underline" onClick={() => void salvar(true)}>É outro produto — cadastrar assim mesmo</button>}
        </div>
      )}
      <button type="button" disabled={salvando} onClick={() => void salvar()} className="btn-primary w-full py-3 text-base">{salvando ? "Salvando…" : editando ? "Salvar alterações" : "Cadastrar item"}</button>
      {scan && <Escaner onFechar={() => setScan(false)} onCodigo={(c) => { setScan(false); if (!f.codigos.includes(c)) up({ codigos: [...f.codigos, c] }); }} />}
    </div>
  );
}
