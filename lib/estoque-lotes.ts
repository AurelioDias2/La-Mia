import { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { aplicarMovimentos, dataOperacional, erro, escolherLocal, isoDia, travarItens, validadeEfetiva, type Tx } from "@/lib/estoque-core";
import { D, ZERO } from "@/lib/estoque-unidades";

/**
 * Abrir uma embalagem: separa a quantidade aberta em um SUBLOTE (código do lote + “-A1”), com validade efetiva =
 * a menor entre a validade do fabricante e (data de abertura + prazo depois de aberto do item). As fechadas continuam no lote original.
 * Duas movimentações ligadas (sai do lote, entra no sublote): o saldo total do item não muda.
 */
export async function abrirEmbalagem(tx: Tx, p: { userId: string; lotId: string; quantity: Prisma.Decimal; locationId?: string | null; chave?: string | null; dias?: number | null }) {
  const lote = await tx.stockLot.findUnique({ where: { id: p.lotId }, include: { item: true } });
  if (!lote) throw erro("NAO_ENCONTRADO", "Lote não encontrado.");
  if (lote.status !== "UTIL") throw erro("LOTE_INDISPONIVEL", "Esse lote não está em uso (quarentena ou descartado).");
  const dias = p.dias ?? lote.item.shelfLifeAfterOpeningDays;
  if (!dias || dias < 1) throw erro("SEM_PRAZO_ABERTO", `${lote.item.name} não tem “validade depois de aberto”. Cadastre no item (Gestor) ou informe os dias agora.`);
  if (p.quantity.lte(0)) throw erro("QUANTIDADE_INVALIDA", "Informe a quantidade da embalagem aberta.");
  const loc = await escolherLocal(tx, p.locationId);
  await travarItens(tx, [lote.itemId]);
  const hoje = dataOperacional();
  const original = lote.parentLotId ? await tx.stockLot.findUnique({ where: { id: lote.parentLotId } }) : lote;
  const validadeAberta = new Date(hoje.getTime() + dias * 86400000);
  const base = validadeEfetiva(lote);
  const efetiva = base && base < validadeAberta ? base : validadeAberta;
  const raiz = original ?? lote;
  const n = (await tx.stockLot.count({ where: { itemId: lote.itemId, parentLotId: raiz.id } })) + 1;
  const sub = await tx.stockLot.create({
    data: { itemId: lote.itemId, code: `${raiz.code}-A${n}`, expiresAt: lote.expiresAt, effectiveExpiresAt: efetiva, openedAt: hoje, parentLotId: raiz.id, status: "UTIL", manufacturedAt: lote.manufacturedAt, receivedAt: lote.receivedAt, supplierName: lote.supplierName, invoiceId: lote.invoiceId, unitCostCents: lote.unitCostCents },
  });
  const grupo = `abr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const comum = { itemId: lote.itemId, locationId: loc.id, kind: "TRANSFERENCIA" as const, reason: "ABERTURA_EMBALAGEM", operationalDate: hoje, userId: p.userId, groupId: grupo, refType: "ABERTURA", refId: sub.id };
  await aplicarMovimentos(tx, [
    { ...comum, lotId: lote.id, quantity: p.quantity.neg(), idempotencyKey: p.chave ? `${p.chave}:o` : null },
    { ...comum, lotId: sub.id, quantity: p.quantity, idempotencyKey: p.chave ? `${p.chave}:d` : null },
  ]);
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_EMBALAGEM_ABERTA", targetType: "StockLot", targetId: sub.id, metadata: { lote: lote.code, sublote: sub.code, quantidade: p.quantity.toString(), venceEm: isoDia(efetiva) } });
  return { lotId: sub.id, code: sub.code, validadeEfetiva: isoDia(efetiva) };
}

/** Dados que vão na etiqueta (QR e código de barras são desenhados no navegador). */
export async function dadosDaEtiqueta(tx: Tx, p: { itemId: string; lotId?: string | null }) {
  const it = await tx.stockItem.findUnique({ where: { id: p.itemId }, include: { codes: true } });
  if (!it) throw erro("NAO_ENCONTRADO", "Item não encontrado.");
  const lote = p.lotId ? await tx.stockLot.findFirst({ where: { id: p.lotId, itemId: p.itemId } }) : null;
  const barras = it.codes.find((c) => c.kind === "EAN")?.code ?? it.internalCode;
  const validade = lote ? validadeEfetiva(lote) : null;
  return {
    itemId: it.id, nome: it.name, codigoInterno: it.internalCode, codigoBarras: barras,
    lote: lote?.code ?? null, validade: validade ? isoDia(validade) : null, fabricacao: lote?.manufacturedAt ? isoDia(lote.manufacturedAt) : null,
    aberta: !!lote?.openedAt, abertaEm: lote?.openedAt ? isoDia(lote.openedAt) : null,
    qr: JSON.stringify({ i: it.internalCode, l: lote?.code ?? null }), // lido no site: abre o item/lote
  };
}

export { ZERO, D };
