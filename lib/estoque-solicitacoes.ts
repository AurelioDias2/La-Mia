import { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { erro, isoDia, type Tx } from "@/lib/estoque-core";
import { salvarFornecedor } from "@/lib/estoque-compras";
import { D, ZERO } from "@/lib/estoque-unidades";
import type { NivelEstoque } from "@/lib/estoque-permissoes";

// Solicitações: a Administração EXCLUI direto; quem não é da Administração PEDE (com motivo) e a Administração aprova ou recusa.
// Regra de ouro de "excluir": só apaga de vez o que NUNCA foi usado. O que já tem histórico (movimentos, pedidos, produções…)
// é DESATIVADO — some das listas, mas o histórico e os relatórios continuam certos. Nada com saldo é removido.

export const TIPOS_SOLICITACAO = [
  "EXCLUIR_ITEM", "EXCLUIR_LOCAL", "EXCLUIR_FORNECEDOR", "EXCLUIR_RECEITA", "EXCLUIR_PEDIDO", "EXCLUIR_COTACAO",
  "EXCLUIR_NOTA", "EXCLUIR_INVENTARIO", "EXCLUIR_TRANSFERENCIA", "EXCLUIR_PRODUCAO", "EXCLUIR_PERDA",
  "ADICIONAR_LOCAL", "ADICIONAR_FORNECEDOR", "OUTRO",
] as const;
export type TipoSolicitacao = (typeof TIPOS_SOLICITACAO)[number];

export const ROTULO_SOLICITACAO: Record<TipoSolicitacao, string> = {
  EXCLUIR_ITEM: "Excluir produto", EXCLUIR_LOCAL: "Excluir local", EXCLUIR_FORNECEDOR: "Excluir fornecedor", EXCLUIR_RECEITA: "Excluir receita",
  EXCLUIR_PEDIDO: "Excluir pedido de compra", EXCLUIR_COTACAO: "Excluir cotação", EXCLUIR_NOTA: "Excluir nota fiscal", EXCLUIR_INVENTARIO: "Excluir contagem de inventário",
  EXCLUIR_TRANSFERENCIA: "Excluir transferência", EXCLUIR_PRODUCAO: "Excluir ordem de produção", EXCLUIR_PERDA: "Excluir registro de perda",
  ADICIONAR_LOCAL: "Adicionar local", ADICIONAR_FORNECEDOR: "Adicionar fornecedor", OUTRO: "Outro pedido",
};

export const ehExclusao = (k: string) => k.startsWith("EXCLUIR_");
export const ehInclusao = (k: string) => k.startsWith("ADICIONAR_");
const ORDEM: Record<NivelEstoque, number> = { OPERADOR: 1, PRODUCAO: 2, GESTOR: 3, ADMIN: 4 };
/** Quem executa na hora, sem pedir: excluir = Administração; adicionar = Gestor ou Administração; "outro" nunca (é só um recado). */
export const executaDireto = (kind: string, nivel: NivelEstoque) => (ehExclusao(kind) ? nivel === "ADMIN" : ehInclusao(kind) ? ORDEM[nivel] >= ORDEM.GESTOR : false);

type Alvo = { rotulo: string };
type Resultado = string;

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
/** Junta o que impede apagar de vez ("3 movimentações, 1 pedido"). Vazio = nunca foi usado. */
const usos = (itens: [number, string, string][]) => itens.filter(([n]) => n > 0).map(([n, um, varios]) => plural(n, um, varios)).join(", ");

// ---------------------------------------------------------------------------
// Cada tipo: `conferir` (existe? pode?) devolve o nome; `executar` faz de verdade.
// ---------------------------------------------------------------------------

async function itemInfo(tx: Tx, id: string) {
  const it = await tx.stockItem.findUnique({ where: { id } });
  if (!it) throw erro("NAO_ENCONTRADO", "Esse produto não existe mais.");
  return it;
}
async function saldoTotalDoItem(tx: Tx, itemId: string) {
  const r = await tx.stockMovement.aggregate({ where: { itemId }, _sum: { quantity: true } });
  return r._sum.quantity ?? ZERO;
}

export type ModoExclusaoItem = "APAGAR_TUDO" | "DESATIVAR";

/** O que existe ligado a um produto (para a pergunta de confirmação da Administração): saldo, histórico e receitas. */
export async function previaExclusaoItem(tx: Tx, id: string) {
  const it = await itemInfo(tx, id);
  const saldo = await saldoTotalDoItem(tx, id);
  const [mov, res, cont, comp, prod, trf, nota, perda, cot1, cot2, linhasReceita, receitaDele] = await Promise.all([
    tx.stockMovement.count({ where: { itemId: id } }), tx.stockReservation.count({ where: { itemId: id } }), tx.stockCountLine.count({ where: { itemId: id } }),
    tx.stockPurchaseLine.count({ where: { itemId: id } }), tx.stockProductionLine.count({ where: { itemId: id } }), tx.stockTransferLine.count({ where: { itemId: id } }),
    tx.stockInvoiceLine.count({ where: { itemId: id } }), tx.stockLoss.count({ where: { itemId: id } }), tx.stockQuoteItem.count({ where: { itemId: id } }), tx.stockQuoteOffer.count({ where: { itemId: id } }),
    tx.stockRecipeLine.findMany({ where: { itemId: id }, select: { version: { select: { recipe: { select: { name: true } } } } } }), tx.stockRecipe.findUnique({ where: { productItemId: id }, select: { name: true } }),
  ]);
  const emReceitas = [...new Set([...linhasReceita.map((l) => l.version.recipe.name), ...(receitaDele ? [receitaDele.name] : [])])];
  const historico = usos([[mov, "movimentação", "movimentações"], [res, "reserva", "reservas"], [cont, "contagem", "contagens"], [comp, "pedido de compra", "pedidos de compra"], [prod, "produção", "produções"], [trf, "transferência", "transferências"], [nota, "nota fiscal", "notas fiscais"], [perda, "perda", "perdas"], [cot1 + cot2, "cotação", "cotações"]]);
  return { nome: it.name, unidade: it.unit, saldo: saldo.toString(), historico, emReceitas };
}

async function excluirItem(tx: Tx, id: string, userId: string, modo?: ModoExclusaoItem): Promise<Resultado> {
  const it = await itemInfo(tx, id);
  const prev = await previaExclusaoItem(tx, id);
  const saldo = D(prev.saldo);

  if (modo === "DESATIVAR") {
    await tx.stockItem.update({ where: { id }, data: { active: false } });
    await logAudit(tx, { actorId: userId, action: "ESTOQUE_ITEM_DESATIVADO", targetType: "StockItem", targetId: id, metadata: { nome: it.name, saldo: prev.saldo } });
    return `“${it.name}” foi DESATIVADO (some das listas; o histórico${saldo.eq(0) ? "" : " e o saldo"} ficam guardados). Dá para reativar depois.`;
  }

  if (modo === "APAGAR_TUDO") {
    if (prev.emReceitas.length) throw erro("EM_RECEITA", `“${it.name}” é usado nas receitas: ${prev.emReceitas.join(", ")}. Tire-o das receitas (Produção > Receitas > Editar) e tente de novo.`);
    const pedidos = [...new Set((await tx.stockPurchaseLine.findMany({ where: { itemId: id }, select: { orderId: true } })).map((l) => l.orderId))];
    const trfs = [...new Set((await tx.stockTransferLine.findMany({ where: { itemId: id }, select: { transferId: true } })).map((l) => l.transferId))];
    await tx.stockMovement.deleteMany({ where: { itemId: id } });
    await tx.stockReservation.deleteMany({ where: { itemId: id } });
    await tx.stockCountLine.deleteMany({ where: { itemId: id } });
    await tx.stockPurchaseLine.deleteMany({ where: { itemId: id } });
    await tx.stockProductionLine.deleteMany({ where: { itemId: id } });
    await tx.stockTransferLine.deleteMany({ where: { itemId: id } });
    await tx.stockInvoiceLine.updateMany({ where: { itemId: id }, data: { itemId: null } });
    await tx.stockLoss.deleteMany({ where: { itemId: id } });
    await tx.stockQuoteItem.deleteMany({ where: { itemId: id } });
    await tx.stockQuoteOffer.deleteMany({ where: { itemId: id } });
    await tx.stockInvoiceLink.deleteMany({ where: { itemId: id } });
    // Pedidos e transferências que só tinham esse produto ficariam vazios: saem junto.
    if (pedidos.length) await tx.stockPurchaseOrder.deleteMany({ where: { id: { in: pedidos }, lines: { none: {} } } });
    if (trfs.length) await tx.stockTransfer.deleteMany({ where: { id: { in: trfs }, lines: { none: {} } } });
    await tx.stockItem.delete({ where: { id } });
    await logAudit(tx, { actorId: userId, action: "ESTOQUE_ITEM_EXCLUIDO_COM_HISTORICO", targetType: "StockItem", targetId: id, metadata: { nome: it.name, codigo: it.internalCode, saldoApagado: prev.saldo, historicoApagado: prev.historico } });
    return `“${it.name}” foi excluído de vez${prev.historico ? `, junto com o histórico dele (${prev.historico})` : ""}.`;
  }

  // Modo padrão (pedido aprovado sem escolha): só apaga se nunca foi usado; senão desativa. Com saldo, recusa.
  if (!saldo.eq(0)) throw erro("TEM_SALDO", `“${it.name}” ainda tem ${prev.saldo} ${it.unit.toLowerCase()} em estoque. Escolha “Excluir de vez” ou “Só desativar”, ou ajuste a quantidade antes.`);
  if (prev.historico) {
    await tx.stockItem.update({ where: { id }, data: { active: false } });
    await logAudit(tx, { actorId: userId, action: "ESTOQUE_ITEM_DESATIVADO", targetType: "StockItem", targetId: id, metadata: { nome: it.name, motivo: "exclusão com histórico" } });
    return `“${it.name}” já tem histórico (${prev.historico}); por isso foi DESATIVADO (some das listas, o histórico fica). Dá para reativar depois.`;
  }
  await tx.stockInvoiceLink.deleteMany({ where: { itemId: id } });
  await tx.stockItem.delete({ where: { id } });
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_ITEM_EXCLUIDO", targetType: "StockItem", targetId: id, metadata: { nome: it.name, codigo: it.internalCode } });
  return `“${it.name}” foi excluído de vez (nunca tinha sido usado).`;
}

async function excluirLocal(tx: Tx, id: string, userId: string): Promise<Resultado> {
  const l = await tx.stockLocation.findUnique({ where: { id } });
  if (!l) throw erro("NAO_ENCONTRADO", "Esse local não existe mais.");
  if (l.isDefault) throw erro("LOCAL_PADRAO", "O local padrão não pode ser excluído. Marque outro como padrão primeiro.");
  const saldos = await tx.stockMovement.groupBy({ by: ["itemId"], where: { locationId: id }, _sum: { quantity: true } });
  if (saldos.some((s) => !(s._sum.quantity ?? ZERO).eq(0))) throw erro("TEM_SALDO", `“${l.name}” ainda tem produtos com saldo. Transfira ou dê baixa antes de excluir.`);
  const [mov, res, cont, prod, fech, trf, perda, padrao, nota] = await Promise.all([
    tx.stockMovement.count({ where: { locationId: id } }), tx.stockReservation.count({ where: { locationId: id } }), tx.stockCount.count({ where: { locationId: id } }),
    tx.stockProductionOrder.count({ where: { locationId: id } }), tx.stockDailyClosing.count({ where: { locationId: id } }),
    tx.stockTransfer.count({ where: { OR: [{ fromLocationId: id }, { toLocationId: id }] } }), tx.stockLoss.count({ where: { locationId: id } }),
    tx.stockItem.count({ where: { defaultLocationId: id } }), tx.stockInvoice.count({ where: { locationId: id } }),
  ]);
  const em = usos([[mov, "movimentação", "movimentações"], [res, "reserva", "reservas"], [cont, "contagem", "contagens"], [prod, "produção", "produções"], [fech, "baixa diária", "baixas diárias"], [trf, "transferência", "transferências"], [perda, "perda", "perdas"], [nota, "nota fiscal", "notas fiscais"]]);
  if (em) {
    await tx.stockLocation.update({ where: { id }, data: { active: false } });
    await logAudit(tx, { actorId: userId, action: "ESTOQUE_LOCAL_DESATIVADO", targetType: "StockLocation", targetId: id, metadata: { nome: l.name } });
    return `“${l.name}” já tem histórico (${em}); por isso foi DESATIVADO (não aparece mais para escolher, o histórico fica).`;
  }
  if (padrao) await tx.stockItem.updateMany({ where: { defaultLocationId: id }, data: { defaultLocationId: null } });
  await tx.stockLocation.delete({ where: { id } });
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_LOCAL_EXCLUIDO", targetType: "StockLocation", targetId: id, metadata: { nome: l.name } });
  return `“${l.name}” foi excluído de vez (nunca tinha sido usado).`;
}

async function excluirFornecedor(tx: Tx, id: string, userId: string): Promise<Resultado> {
  const f = await tx.stockSupplier.findUnique({ where: { id } });
  if (!f) throw erro("NAO_ENCONTRADO", "Esse fornecedor não existe mais.");
  const [ped, ofertas] = await Promise.all([tx.stockPurchaseOrder.count({ where: { supplierId: id } }), tx.stockQuoteOffer.count({ where: { supplierId: id } })]);
  const em = usos([[ped, "pedido de compra", "pedidos de compra"], [ofertas, "oferta de cotação", "ofertas de cotação"]]);
  if (em) {
    await tx.stockSupplier.update({ where: { id }, data: { active: false } });
    await logAudit(tx, { actorId: userId, action: "ESTOQUE_FORNECEDOR_DESATIVADO", targetType: "StockSupplier", targetId: id, metadata: { nome: f.name } });
    return `“${f.name}” já tem histórico (${em}); por isso foi DESATIVADO (não aparece mais para novos pedidos, o histórico fica).`;
  }
  await tx.stockSupplier.delete({ where: { id } }); // vínculos com produtos caem junto; o "fornecedor preferido" dos produtos fica vazio
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_FORNECEDOR_EXCLUIDO", targetType: "StockSupplier", targetId: id, metadata: { nome: f.name } });
  return `“${f.name}” foi excluído de vez (nunca tinha sido usado).`;
}

async function excluirReceita(tx: Tx, id: string, userId: string): Promise<Resultado> {
  const r = await tx.stockRecipe.findUnique({ where: { id } });
  if (!r) throw erro("NAO_ENCONTRADO", "Essa receita não existe mais.");
  const ordens = await tx.stockProductionOrder.count({ where: { version: { recipeId: id } } });
  if (ordens > 0) {
    await tx.stockRecipe.update({ where: { id }, data: { active: false } });
    await logAudit(tx, { actorId: userId, action: "ESTOQUE_RECEITA_DESATIVADA", targetType: "StockRecipe", targetId: id, metadata: { nome: r.name } });
    return `A receita “${r.name}” já foi usada em ${plural(ordens, "produção", "produções")}; por isso foi DESATIVADA (não aparece mais para produzir, o histórico fica).`;
  }
  await tx.stockRecipe.delete({ where: { id } }); // versões e linhas caem junto
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_RECEITA_EXCLUIDA", targetType: "StockRecipe", targetId: id, metadata: { nome: r.name } });
  return `A receita “${r.name}” foi excluída de vez (nunca tinha sido usada).`;
}

async function excluirPedido(tx: Tx, id: string, userId: string): Promise<Resultado> {
  const p = await tx.stockPurchaseOrder.findUnique({ where: { id }, include: { supplier: true, lines: { select: { receivedQty: true } } } });
  if (!p) throw erro("NAO_ENCONTRADO", "Esse pedido não existe mais.");
  if (p.lines.some((l) => l.receivedQty.gt(0))) throw erro("PEDIDO_RECEBIDO", `O pedido #${p.number} já recebeu mercadoria (o estoque subiu), então não pode ser excluído. Para desfazer, estorne as entradas.`);
  if (!["RASCUNHO", "CANCELADO"].includes(p.status)) throw erro("PEDIDO_ABERTO", `O pedido #${p.number} está em andamento. Cancele o pedido primeiro; depois dá para excluir.`);
  await tx.stockPurchaseOrder.delete({ where: { id } });
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_PEDIDO_EXCLUIDO", targetType: "StockPurchaseOrder", targetId: id, metadata: { numero: p.number, fornecedor: p.supplier.name } });
  return `O pedido #${p.number} (${p.supplier.name}) foi excluído.`;
}

async function excluirCotacao(tx: Tx, id: string, userId: string): Promise<Resultado> {
  const q = await tx.stockQuote.findUnique({ where: { id } });
  if (!q) throw erro("NAO_ENCONTRADO", "Essa cotação não existe mais.");
  await tx.stockQuote.delete({ where: { id } }); // itens e ofertas caem junto; os pedidos que ela gerou continuam
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_COTACAO_EXCLUIDA", targetType: "StockQuote", targetId: id, metadata: { numero: q.number } });
  return `A cotação #${q.number} foi excluída${q.orderIds.length ? " (os pedidos que ela gerou continuam)" : ""}.`;
}

async function excluirNota(tx: Tx, id: string, userId: string): Promise<Resultado> {
  const n = await tx.stockInvoice.findUnique({ where: { id }, select: { id: true, status: true, number: true, supplierName: true } });
  if (!n) throw erro("NAO_ENCONTRADA", "Essa nota não existe mais.");
  if (n.status === "EFETIVADA") throw erro("NOTA_EFETIVADA", "Essa nota já deu entrada no estoque, então não pode ser excluída. Para desfazer, estorne as entradas dela.");
  await tx.stockInvoice.delete({ where: { id } });
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_NOTA_EXCLUIDA", targetType: "StockInvoice", targetId: id, metadata: { numero: n.number, fornecedor: n.supplierName } });
  return `A nota ${n.number ?? ""}${n.supplierName ? ` de ${n.supplierName}` : ""} foi excluída.`.replace(/\s+/g, " ");
}

async function excluirInventario(tx: Tx, id: string, userId: string): Promise<Resultado> {
  const c = await tx.stockCount.findUnique({ where: { id } });
  if (!c) throw erro("NAO_ENCONTRADA", "Essa contagem não existe mais.");
  if (c.status === "APLICADA") throw erro("CONTAGEM_APLICADA", `A contagem #${c.number} já ajustou o estoque, então não pode ser excluída (ela é o registro dos ajustes).`);
  await tx.stockCount.delete({ where: { id } });
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_INVENTARIO_EXCLUIDO", targetType: "StockCount", targetId: id, metadata: { numero: c.number } });
  return `A contagem #${c.number} foi excluída.`;
}

async function excluirTransferencia(tx: Tx, id: string, userId: string): Promise<Resultado> {
  const t = await tx.stockTransfer.findUnique({ where: { id } });
  if (!t) throw erro("NAO_ENCONTRADA", "Essa transferência não existe mais.");
  if (!["SOLICITADA", "RECUSADA", "CANCELADA"].includes(t.status)) throw erro("TRANSFERENCIA_MOVIMENTOU", `A transferência #${t.number} já movimentou o estoque (${t.status === "EM_TRANSITO" ? "está a caminho" : "foi recebida"}), então não pode ser excluída. Para desfazer, estorne os lançamentos.`);
  await tx.stockTransfer.delete({ where: { id } });
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_TRANSFERENCIA_EXCLUIDA", targetType: "StockTransfer", targetId: id, metadata: { numero: t.number } });
  return `A transferência #${t.number} foi excluída.`;
}

async function excluirProducao(tx: Tx, id: string, userId: string): Promise<Resultado> {
  const o = await tx.stockProductionOrder.findUnique({ where: { id } });
  if (!o) throw erro("NAO_ENCONTRADA", "Essa ordem de produção não existe mais.");
  const mov = await tx.stockMovement.count({ where: { refType: "PRODUCAO", refId: id } });
  if (mov > 0 || ["CONCLUIDA", "ESTORNADA"].includes(o.status)) throw erro("PRODUCAO_MOVIMENTOU", `A produção #${o.number} já mexeu no estoque, então não pode ser excluída. Para desfazer, use “Estornar” na própria produção.`);
  await tx.stockProductionOrder.delete({ where: { id } }); // linhas e reservas caem junto
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_PRODUCAO_EXCLUIDA", targetType: "StockProductionOrder", targetId: id, metadata: { numero: o.number } });
  return `A ordem de produção #${o.number} foi excluída.`;
}

async function excluirPerda(tx: Tx, id: string, userId: string): Promise<Resultado> {
  const l = await tx.stockLoss.findUnique({ where: { id } });
  if (!l) throw erro("NAO_ENCONTRADA", "Esse registro de perda não existe mais.");
  if (l.status === "EFETIVADA") throw erro("PERDA_EFETIVADA", "Essa perda já baixou o estoque, então não pode ser excluída. Para desfazer, estorne o lançamento dela no extrato do produto.");
  await tx.stockLoss.delete({ where: { id } });
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_PERDA_EXCLUIDA", targetType: "StockLoss", targetId: id });
  return "O registro de perda foi excluído.";
}

async function adicionarLocal(tx: Tx, payload: unknown, userId: string): Promise<Resultado> {
  const nome = String((payload as { name?: string } | null)?.name ?? "").trim();
  if (nome.length < 2) throw erro("NOME_OBRIGATORIO", "Informe o nome do local.");
  if (await tx.stockLocation.findFirst({ where: { name: nome } })) throw erro("LOCAL_REPETIDO", `Já existe um local chamado “${nome}”.`);
  const l = await tx.stockLocation.create({ data: { name: nome } });
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_LOCAL_SALVO", targetType: "StockLocation", targetId: l.id, metadata: { nome } });
  return `O local “${nome}” foi criado.`;
}

async function adicionarFornecedor(tx: Tx, payload: unknown, userId: string): Promise<Resultado> {
  const p = (payload ?? {}) as { name?: string; contact?: string | null; phone?: string | null; email?: string | null; leadTimeDays?: number };
  const f = await salvarFornecedor(tx, { userId, name: String(p.name ?? ""), contact: p.contact, phone: p.phone, email: p.email, leadTimeDays: p.leadTimeDays });
  return `O fornecedor “${f.name}” foi criado.`;
}

/** Qualquer erro de “tem coisa ligada” do banco vira uma frase clara em vez de falha técnica. */
const EXECUTORES: Record<Exclude<TipoSolicitacao, "OUTRO">, (tx: Tx, alvo: string | null, payload: unknown, userId: string) => Promise<Resultado>> = {
  EXCLUIR_ITEM: (tx, a, p, u) => excluirItem(tx, a ?? "", u, (p as { modo?: ModoExclusaoItem } | null)?.modo),
  EXCLUIR_LOCAL: (tx, a, _p, u) => excluirLocal(tx, a ?? "", u),
  EXCLUIR_FORNECEDOR: (tx, a, _p, u) => excluirFornecedor(tx, a ?? "", u),
  EXCLUIR_RECEITA: (tx, a, _p, u) => excluirReceita(tx, a ?? "", u),
  EXCLUIR_PEDIDO: (tx, a, _p, u) => excluirPedido(tx, a ?? "", u),
  EXCLUIR_COTACAO: (tx, a, _p, u) => excluirCotacao(tx, a ?? "", u),
  EXCLUIR_NOTA: (tx, a, _p, u) => excluirNota(tx, a ?? "", u),
  EXCLUIR_INVENTARIO: (tx, a, _p, u) => excluirInventario(tx, a ?? "", u),
  EXCLUIR_TRANSFERENCIA: (tx, a, _p, u) => excluirTransferencia(tx, a ?? "", u),
  EXCLUIR_PRODUCAO: (tx, a, _p, u) => excluirProducao(tx, a ?? "", u),
  EXCLUIR_PERDA: (tx, a, _p, u) => excluirPerda(tx, a ?? "", u),
  ADICIONAR_LOCAL: (tx, _a, p, u) => adicionarLocal(tx, p, u),
  ADICIONAR_FORNECEDOR: (tx, _a, p, u) => adicionarFornecedor(tx, p, u),
};

/** Nome legível do alvo (guardado no pedido, porque depois de excluir o registro some). */
async function rotuloDoAlvo(tx: Tx, kind: TipoSolicitacao, id: string | null | undefined, payload: unknown): Promise<Alvo> {
  if (ehInclusao(kind)) return { rotulo: String((payload as { name?: string } | null)?.name ?? "").trim() || "(sem nome)" };
  if (kind === "OUTRO" || !id) return { rotulo: "" };
  const num = (n: number | undefined, pref: string) => (n === undefined ? null : `${pref} #${n}`);
  const r: string | null | undefined =
    kind === "EXCLUIR_ITEM" ? (await tx.stockItem.findUnique({ where: { id }, select: { name: true } }))?.name
    : kind === "EXCLUIR_LOCAL" ? (await tx.stockLocation.findUnique({ where: { id }, select: { name: true } }))?.name
    : kind === "EXCLUIR_FORNECEDOR" ? (await tx.stockSupplier.findUnique({ where: { id }, select: { name: true } }))?.name
    : kind === "EXCLUIR_RECEITA" ? (await tx.stockRecipe.findUnique({ where: { id }, select: { name: true } }))?.name
    : kind === "EXCLUIR_PEDIDO" ? await tx.stockPurchaseOrder.findUnique({ where: { id }, select: { number: true, supplier: { select: { name: true } } } }).then((p) => (p ? `${num(p.number, "Pedido")} · ${p.supplier.name}` : null))
    : kind === "EXCLUIR_COTACAO" ? num((await tx.stockQuote.findUnique({ where: { id }, select: { number: true } }))?.number, "Cotação")
    : kind === "EXCLUIR_NOTA" ? await tx.stockInvoice.findUnique({ where: { id }, select: { number: true, supplierName: true } }).then((n) => (n ? `Nota ${n.number ?? "sem número"}${n.supplierName ? ` · ${n.supplierName}` : ""}` : null))
    : kind === "EXCLUIR_INVENTARIO" ? num((await tx.stockCount.findUnique({ where: { id }, select: { number: true } }))?.number, "Contagem")
    : kind === "EXCLUIR_TRANSFERENCIA" ? num((await tx.stockTransfer.findUnique({ where: { id }, select: { number: true } }))?.number, "Transferência")
    : kind === "EXCLUIR_PRODUCAO" ? num((await tx.stockProductionOrder.findUnique({ where: { id }, select: { number: true } }))?.number, "Produção")
    : kind === "EXCLUIR_PERDA" ? await tx.stockLoss.findUnique({ where: { id }, select: { itemId: true, createdAt: true } }).then(async (l) => (l ? `Perda de ${(await tx.stockItem.findUnique({ where: { id: l.itemId }, select: { name: true } }))?.name ?? "produto"} em ${isoDia(l.createdAt).split("-").reverse().join("/")}` : null))
    : null;
  if (!r) throw erro("NAO_ENCONTRADO", "Isso não existe mais (talvez já tenha sido excluído).");
  return { rotulo: r };
}

async function rodar(tx: Tx, kind: TipoSolicitacao, alvo: string | null, payload: unknown, userId: string): Promise<Resultado> {
  if (kind === "OUTRO") return "Pedido marcado como atendido.";
  return EXECUTORES[kind](tx, alvo, payload, userId);
}

// ---------------------------------------------------------------------------
// Criar, resolver, cancelar, listar
// ---------------------------------------------------------------------------

export async function solicitar(tx: Tx, p: { userId: string; nivel: NivelEstoque; kind: TipoSolicitacao; targetId?: string | null; payload?: unknown; reason: string }) {
  const motivo = p.reason.trim();
  if (motivo.length < 3) throw erro("MOTIVO_OBRIGATORIO", "Explique o motivo (pelo menos uma frase curta).");
  if (ehExclusao(p.kind) && !p.targetId) throw erro("ALVO_OBRIGATORIO", "Escolha o que você quer excluir.");
  if (ehInclusao(p.kind) && !String((p.payload as { name?: string } | null)?.name ?? "").trim()) throw erro("NOME_OBRIGATORIO", "Informe o nome do que quer adicionar.");
  const { rotulo } = await rotuloDoAlvo(tx, p.kind, p.targetId, p.payload);
  const direto = executaDireto(p.kind, p.nivel);
  if (!direto) {
    const igual = await tx.stockRequest.findFirst({ where: { status: "PENDENTE", kind: p.kind, ...(p.targetId ? { targetId: p.targetId } : { targetLabel: rotulo }) } });
    if (igual) throw erro("JA_SOLICITADO", `Já existe o pedido #${igual.number} para isso, aguardando a Administração.`);
  }
  // “Excluir de vez / só desativar” é decisão da Administração: o que um colaborador mandar nesse campo é ignorado.
  const payload = direto ? p.payload : p.payload && typeof p.payload === "object" ? Object.fromEntries(Object.entries(p.payload as object).filter(([k]) => k !== "modo")) : p.payload;
  const base = { kind: p.kind, targetId: p.targetId ?? null, targetLabel: rotulo || null, payload: (payload ?? undefined) as Prisma.InputJsonValue | undefined, reason: motivo, requestedById: p.userId };
  if (direto) {
    const result = await rodar(tx, p.kind, p.targetId ?? null, payload, p.userId);
    const s = await tx.stockRequest.create({ data: { ...base, status: "APROVADA", resolvedById: p.userId, resolvedAt: new Date(), result } });
    return { id: s.id, numero: s.number, executado: true as const, resultado: result };
  }
  const s = await tx.stockRequest.create({ data: base });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_SOLICITACAO_CRIADA", targetType: "StockRequest", targetId: s.id, metadata: { tipo: p.kind, alvo: rotulo } });
  return { id: s.id, numero: s.number, executado: false as const, resultado: null };
}

export async function resolverSolicitacao(tx: Tx, p: { id: string; userId: string; aprovar: boolean; nota?: string | null; modo?: ModoExclusaoItem | null }) {
  const s = await tx.stockRequest.findUnique({ where: { id: p.id } });
  if (!s) throw erro("NAO_ENCONTRADA", "Pedido não encontrado.");
  if (s.status !== "PENDENTE") throw erro("JA_RESOLVIDA", "Esse pedido já foi resolvido.");
  if (!p.aprovar) {
    if ((p.nota?.trim().length ?? 0) < 3) throw erro("MOTIVO_OBRIGATORIO", "Explique o motivo de recusar.");
    await tx.stockRequest.update({ where: { id: s.id }, data: { status: "RECUSADA", resolvedById: p.userId, resolvedAt: new Date(), resolutionNote: p.nota!.trim() } });
    await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_SOLICITACAO_RECUSADA", targetType: "StockRequest", targetId: s.id });
    return { resultado: null };
  }
  const dados = p.modo && s.kind === "EXCLUIR_ITEM" ? { ...((s.payload as object | null) ?? {}), modo: p.modo } : s.payload;
  const result = await rodar(tx, s.kind as TipoSolicitacao, s.targetId, dados, p.userId);
  await tx.stockRequest.update({ where: { id: s.id }, data: { status: "APROVADA", resolvedById: p.userId, resolvedAt: new Date(), resolutionNote: p.nota?.trim() || null, result } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_SOLICITACAO_APROVADA", targetType: "StockRequest", targetId: s.id, metadata: { tipo: s.kind, resultado: result } });
  return { resultado: result };
}

export async function cancelarSolicitacao(tx: Tx, p: { id: string; userId: string }) {
  const s = await tx.stockRequest.findUnique({ where: { id: p.id } });
  if (!s || s.requestedById !== p.userId) throw erro("NAO_ENCONTRADA", "Pedido não encontrado.");
  if (s.status !== "PENDENTE") throw erro("JA_RESOLVIDA", "Esse pedido já foi resolvido.");
  await tx.stockRequest.update({ where: { id: s.id }, data: { status: "CANCELADA", resolvedAt: new Date(), resolvedById: p.userId } });
}

export async function listarSolicitacoes(tx: Tx, f: { status?: string | null; userId?: string | null }) {
  const rows = await tx.stockRequest.findMany({ where: { ...(f.status ? { status: f.status } : {}), ...(f.userId ? { requestedById: f.userId } : {}) }, orderBy: { createdAt: "desc" }, take: 200 });
  const ids = [...new Set(rows.flatMap((r) => [r.requestedById, r.resolvedById].filter((x): x is string => !!x)))];
  const users = new Map((await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  return rows.map((r) => ({
    id: r.id, numero: r.number, tipo: r.kind, rotuloTipo: ROTULO_SOLICITACAO[r.kind as TipoSolicitacao] ?? r.kind, alvo: r.targetLabel, dados: r.payload, motivo: r.reason, status: r.status,
    pedidoPor: users.get(r.requestedById) ?? "?", criadoEm: r.createdAt.toISOString(), resolvidoPor: r.resolvedById ? users.get(r.resolvedById) ?? "?" : null, resolvidoEm: r.resolvedAt?.toISOString() ?? null, resolucao: r.resolutionNote, resultado: r.result,
  }));
}
