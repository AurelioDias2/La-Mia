import type { OrderCategory, OrderProductKind } from "@prisma/client";

// Cálculo de preço e validação comercial (puro: recebe o cardápio já carregado do banco).

export type Componente = { id: string; role: "MASSA" | "RECHEIO"; name: string; category: OrderCategory };
export type Combo = { id: string; name: string; massaId: string; recheioId: string };
export type PrecoCookao = { category: OrderCategory; sizeCm: number; priceCents: number; weightLabel: string; slicesLabel: string };
export type SaborUnit = { id: string; kind: "MINI" | "COOKIE65"; productName: string; name: string; unitPriceCents: number; minUnits: number; minPerFlavor: number };
export type Catalogo = {
  fruitAddonCents: number;
  componentes: Componente[];
  combos: Combo[];
  precosCookao: PrecoCookao[];
  saboresUnit: SaborUnit[];
};

export type EntradaCookao = { kind: "COOKAO"; sizeCm: number; comboId?: string | null; massaId?: string | null; recheioId?: string | null; fruits?: boolean; quantity?: number };
export type EntradaUnit = { kind: "MINI" | "COOKIE65"; sabores: { saborId: string; quantity: number }[]; quantidadeTotalInformada?: number | null };
/** Item livre (só a dona registra): ex.: "Cookies sem recheio" — descrição, quantidade e valor unitário digitados. */
export type EntradaPersonalizado = { kind: "PERSONALIZADO"; descricao: string; quantity: number; unitPriceCents: number };
export type EntradaItem = EntradaCookao | EntradaUnit | EntradaPersonalizado;

export type LinhaItem = {
  kind: OrderProductKind;
  productName: string;
  label: string;
  sizeCm: number | null;
  category: OrderCategory | null;
  massa: string | null;
  recheio: string | null;
  flavor: string | null;
  quantity: number;
  unitPriceCents: number;
  fruits: boolean;
  addonCents: number;
  totalCents: number;
};

export type ResultadoPreco = { linhas: LinhaItem[]; totalCents: number; erros: string[] };

/** A categoria do Cookão é a do componente mais caro (Especial vence Tradicional). */
export const categoriaDoCookao = (a: OrderCategory, b: OrderCategory): OrderCategory => (a === "ESPECIAL" || b === "ESPECIAL" ? "ESPECIAL" : "TRADICIONAL");

export function calcularItens(cat: Catalogo, itens: EntradaItem[]): ResultadoPreco {
  const linhas: LinhaItem[] = [];
  const erros: string[] = [];
  if (itens.length === 0) erros.push("Nenhum item no pedido.");

  for (const it of itens) {
    if (it.kind === "PERSONALIZADO") {
      const desc = it.descricao.trim();
      if (desc.length < 2) { erros.push("Descreva o item personalizado."); continue; }
      if (!Number.isInteger(it.quantity) || it.quantity < 1) { erros.push(`Quantidade inválida em “${desc}”.`); continue; }
      if (!Number.isInteger(it.unitPriceCents) || it.unitPriceCents < 0) { erros.push(`Valor inválido em “${desc}”.`); continue; }
      linhas.push({ kind: "PERSONALIZADO", productName: "Personalizado", sizeCm: null, category: null, massa: null, recheio: null, flavor: null, label: desc, quantity: it.quantity, unitPriceCents: it.unitPriceCents, fruits: false, addonCents: 0, totalCents: it.quantity * it.unitPriceCents });
      continue;
    }
    if (it.kind === "COOKAO") {
      const qtd = it.quantity ?? 1;
      if (!Number.isInteger(qtd) || qtd < 1) { erros.push("Quantidade de cookões inválida."); continue; }
      let massa = cat.componentes.find((c) => c.id === it.massaId && c.role === "MASSA");
      let recheio = cat.componentes.find((c) => c.id === it.recheioId && c.role === "RECHEIO");
      if (it.comboId) {
        const combo = cat.combos.find((c) => c.id === it.comboId);
        if (!combo) { erros.push("Combinação do cookão não encontrada no cardápio."); continue; }
        massa = cat.componentes.find((c) => c.id === combo.massaId);
        recheio = cat.componentes.find((c) => c.id === combo.recheioId);
      }
      if (!massa) { erros.push("Falta escolher a massa do cookão."); continue; }
      if (!recheio) { erros.push("Falta escolher o recheio do cookão."); continue; }
      const categoria = categoriaDoCookao(massa.category, recheio.category);
      const preco = cat.precosCookao.find((p) => p.category === categoria && p.sizeCm === it.sizeCm);
      if (!preco) { erros.push(`Não há preço de cookão ${categoria === "ESPECIAL" ? "especial" : "tradicional"} de ${it.sizeCm} cm no cardápio.`); continue; }
      const frutas = it.fruits === true; // só com "Sim" marcado; senão é Não
      const addon = frutas ? cat.fruitAddonCents : 0;
      linhas.push({
        kind: "COOKAO", productName: "Cookão", sizeCm: it.sizeCm, category: categoria, massa: massa.name, recheio: recheio.name, flavor: null,
        label: `Cookão ${categoria === "ESPECIAL" ? "especial" : "tradicional"} ${it.sizeCm} cm — massa ${massa.name}, recheio ${recheio.name}${frutas ? ", com frutas" : ""}`,
        quantity: qtd, unitPriceCents: preco.priceCents, fruits: frutas, addonCents: addon, totalCents: qtd * (preco.priceCents + addon),
      });
    } else {
      const sabores = it.sabores.filter((s) => s.quantity > 0);
      if (sabores.length === 0) { erros.push("Escolha ao menos um sabor com quantidade."); continue; }
      const total = sabores.reduce((a, s) => a + s.quantity, 0);
      const nome = it.kind === "MINI" ? "mini cookies de 10 g" : "cookies de 65 g";
      let ok = true;
      const vistos = new Set<string>();
      let minTotal = 30, minSabor = 10;
      for (const s of sabores) {
        const f = cat.saboresUnit.find((x) => x.id === s.saborId && x.kind === it.kind);
        if (!f) { erros.push("Sabor não encontrado no cardápio."); ok = false; continue; }
        if (!Number.isInteger(s.quantity)) { erros.push(`Quantidade inválida para ${f.name}.`); ok = false; continue; }
        if (vistos.has(f.id)) { erros.push(`O sabor ${f.name} aparece repetido.`); ok = false; }
        vistos.add(f.id);
        minTotal = f.minUnits; minSabor = f.minPerFlavor;
      }
      if (!ok) continue;
      if (total < minTotal) erros.push(`Pedido mínimo de ${nome}: ${minTotal} unidades (informado: ${total}).`);
      for (const s of sabores) {
        const f = cat.saboresUnit.find((x) => x.id === s.saborId)!;
        if (s.quantity < minSabor) erros.push(`${f.name}: mínimo de ${minSabor} unidades por sabor (informado: ${s.quantity}).`);
      }
      if (it.quantidadeTotalInformada != null && it.quantidadeTotalInformada !== total) {
        erros.push(`A soma dos sabores (${total}) não bate com a quantidade total informada (${it.quantidadeTotalInformada}).`);
      }
      for (const s of sabores) {
        const f = cat.saboresUnit.find((x) => x.id === s.saborId)!;
        linhas.push({
          kind: it.kind, productName: f.productName, sizeCm: null, category: null, massa: null, recheio: null, flavor: f.name,
          label: `${f.productName} — ${f.name}`, quantity: s.quantity, unitPriceCents: f.unitPriceCents, fruits: false, addonCents: 0, totalCents: s.quantity * f.unitPriceCents,
        });
      }
    }
  }
  return { linhas, totalCents: linhas.reduce((a, l) => a + l.totalCents, 0), erros };
}
