
import { criarItem } from "@/lib/estoque-itens";
import { criarReceita } from "@/lib/estoque-producao";
import { salvarFornecedor, vincularItemFornecedor } from "@/lib/estoque-compras";
import { dataOperacional, erro, escolherLocal, registrarEntrada, type Tx } from "@/lib/estoque-core";
import { D } from "@/lib/estoque-unidades";

// Ambiente de teste com dados FICTÍCIOS (marcados com id de origem "demo-…"): dá pra treinar a equipe e depois remover tudo de uma vez.

export async function carregarDemo(tx: Tx, userId: string) {
  if (await tx.stockItem.findFirst({ where: { sourceId: { startsWith: "demo-" } } })) throw erro("DEMO_JA_CARREGADO", "Os dados de exemplo já estão carregados.");
  const loc = await escolherLocal(tx, null);
  const moinho = await salvarFornecedor(tx, { userId, name: "Moinho Exemplo (fictício)", phone: "(98) 90000-0001", leadTimeDays: 3, sourceId: "demo-forn-1" });
  const laticinio = await salvarFornecedor(tx, { userId, name: "Laticínios Exemplo (fictício)", phone: "(98) 90000-0002", leadTimeDays: 2, sourceId: "demo-forn-2" });
  const farinha = await criarItem(tx, { userId, name: "Farinha de trigo (exemplo)", type: "INGREDIENTE", unit: "KG", category: "Secos", codigos: [{ code: "0789000000011" }], aliases: ["trigo", "farinha branca"], costCents: 450, minQty: D(12), targetQty: D(50), safetyQty: D(4), supplierId: moinho.id, sourceId: "demo-farinha", packagings: [{ name: "saco 25 kg", quantity: D(25) }] });
  const fermento = await criarItem(tx, { userId, name: "Fermento biológico (exemplo)", type: "INGREDIENTE", unit: "G", category: "Secos", codigos: [{ code: "0789000000028" }], costCents: 2, minQty: D(200), targetQty: D(1000), supplierId: moinho.id, sourceId: "demo-fermento", trackLots: true });
  const agua = await criarItem(tx, { userId, name: "Água (exemplo, não controla saldo)", type: "INGREDIENTE", unit: "L", controlled: false, sourceId: "demo-agua" });
  const leite = await criarItem(tx, { userId, name: "Leite integral (exemplo)", type: "INGREDIENTE", unit: "L", category: "Laticínios", codigos: [{ code: "0789000000035" }], costCents: 520, minQty: D(10), targetQty: D(36), supplierId: laticinio.id, sourceId: "demo-leite", packagings: [{ name: "caixa com 12", quantity: D(12) }] });
  const caixa = await criarItem(tx, { userId, name: "Caixa de presente (exemplo)", type: "EMBALAGEM", unit: "UN", category: "Embalagens", minQty: D(20), sourceId: "demo-caixa", costCents: 180 });
  const massa = await criarItem(tx, { userId, name: "Massa de cookie pronta (exemplo)", type: "PRODUTO_FABRICADO", unit: "UN", category: "Produção", sourceId: "demo-massa" });
  await vincularItemFornecedor(tx, { userId, supplierId: moinho.id, itemId: farinha.id, priceCents: 450, preferred: true });
  const hoje = dataOperacional();
  const val = (d: number) => new Date(hoje.getTime() + d * 86400000);
  await registrarEntrada(tx, { userId, origin: "Saldo inicial (exemplo)", reason: "SALDO_INICIAL", linhas: [
    { itemId: farinha.id, quantity: D(25) }, { itemId: leite.id, quantity: D(6) }, { itemId: caixa.id, quantity: D(100) },
    { itemId: fermento.id, quantity: D(500), lotCode: "EX-01", expiresAt: val(40) },
  ] });
  await criarReceita(tx, { userId, produtoId: massa.id, nome: "Massa de cookie (exemplo)", rendimento: D(20), linhas: [{ itemId: farinha.id, quantity: D(2) }, { itemId: fermento.id, quantity: D(40) }, { itemId: leite.id, quantity: D("0.5") }, { itemId: agua.id, quantity: D("1.2") }] });
  void loc;
  return { itens: 6, fornecedores: 2 };
}

/** Remove só o que é de exemplo (id de origem "demo-…"), com tudo que depende deles. Dados reais ficam intactos. */
export async function removerDemo(tx: Tx) {
  const itens = await tx.stockItem.findMany({ where: { sourceId: { startsWith: "demo-" } }, select: { id: true } });
  const ids = itens.map((i) => i.id);
  if (!ids.length) throw erro("SEM_DEMO", "Não há dados de exemplo para remover.");
  const emUsoPorReal = await tx.stockRecipe.findFirst({ where: { productItemId: { notIn: ids }, versions: { some: { lines: { some: { itemId: { in: ids } } } } } } });
  if (emUsoPorReal) throw erro("DEMO_EM_USO", "Uma receita real usa um item de exemplo. Tire o item de exemplo dessa receita antes.");
  const receitas = await tx.stockRecipe.findMany({ where: { productItemId: { in: ids } }, select: { id: true } });
  const ordens = await tx.stockProductionOrder.findMany({ where: { version: { recipeId: { in: receitas.map((r) => r.id) } } }, select: { id: true } });
  await tx.stockMovement.updateMany({ where: { itemId: { in: ids } }, data: { reversesId: null } });
  await tx.stockMovement.deleteMany({ where: { itemId: { in: ids } } });
  await tx.stockReservation.deleteMany({ where: { OR: [{ itemId: { in: ids } }, { orderId: { in: ordens.map((o) => o.id) } }] } });
  await tx.stockProductionOrder.deleteMany({ where: { id: { in: ordens.map((o) => o.id) } } });
  await tx.stockPurchaseLine.deleteMany({ where: { itemId: { in: ids } } });
  await tx.stockPurchaseOrder.deleteMany({ where: { lines: { none: {} } } });
  await tx.stockCountLine.deleteMany({ where: { itemId: { in: ids } } });
  await tx.stockRecipe.deleteMany({ where: { id: { in: receitas.map((r) => r.id) } } });
  await tx.stockLot.deleteMany({ where: { itemId: { in: ids } } });
  await tx.stockItem.deleteMany({ where: { id: { in: ids } } });
  await tx.stockSupplier.deleteMany({ where: { sourceId: { startsWith: "demo-" }, items: { none: {} }, purchaseOrders: { none: {} } } });
  return { removidos: ids.length };
}
