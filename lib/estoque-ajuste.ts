import { logAudit } from "@/lib/audit";
import { aplicarMovimentos, dataOperacional, erro, escolherLocal, saldoDoItem, travarItens, type Tx } from "@/lib/estoque-core";
import { Prisma } from "@prisma/client";

/**
 * Ajuste de quantidade pela Administração: ela diz o total CERTO e o sistema lança só a diferença (para mais ou para menos),
 * no histórico, com o motivo. Nada é apagado — se errar, é só ajustar de novo.
 */
export async function ajustarQuantidade(tx: Tx, p: { userId: string; itemId: string; locationId?: string | null; novaQuantidade: Prisma.Decimal; motivo: string }) {
  const motivo = p.motivo.trim();
  if (motivo.length < 3) throw erro("MOTIVO_OBRIGATORIO", "Explique o motivo do ajuste.");
  if (p.novaQuantidade.lt(0)) throw erro("QUANTIDADE_INVALIDA", "A quantidade certa não pode ser negativa.");
  const item = await tx.stockItem.findUnique({ where: { id: p.itemId } });
  if (!item) throw erro("NAO_ENCONTRADO", "Produto não encontrado.");
  if (!item.controlled) throw erro("ITEM_NAO_CONTROLADO", "Esse produto não controla saldo.");
  const local = await escolherLocal(tx, p.locationId);
  await travarItens(tx, [item.id]);
  const antes = (await saldoDoItem(tx, item.id, local.id)).fisico;
  const dif = p.novaQuantidade.sub(antes);
  if (dif.isZero()) throw erro("SEM_DIFERENCA", "Essa já é a quantidade que está no sistema.");
  await aplicarMovimentos(tx, [{
    itemId: item.id, locationId: local.id, quantity: dif, kind: "AJUSTE_INVENTARIO", reason: "AJUSTE_ADMIN", note: `Ajuste da Administração (de ${antes.toString()} para ${p.novaQuantidade.toString()}): ${motivo}`,
    operationalDate: dataOperacional(), userId: p.userId, refType: "AJUSTE_ADMIN", refId: item.id,
  }]);
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_QUANTIDADE_AJUSTADA", targetType: "StockItem", targetId: item.id, metadata: { local: local.name, antes: antes.toString(), depois: p.novaQuantidade.toString(), motivo } });
  return { antes: antes.toString(), depois: p.novaQuantidade.toString(), local: local.name, unidade: item.unit };
}
