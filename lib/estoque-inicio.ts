import { dataOperacional, isoDia, ROTULO_MOTIVO, type Tx } from "@/lib/estoque-core";
import { listarAlertas } from "@/lib/estoque-compras";
import { listarOrdens } from "@/lib/estoque-producao";

/** Tela inicial: o que precisa de atenção hoje (reposição), produção do dia e o que aconteceu por último. */
export async function dadosDoInicio(tx: Tx) {
  const hoje = dataOperacional();
  const [alertas, producao, recentes, abertas, atrasados, aVencer] = await Promise.all([
    listarAlertas(tx),
    listarOrdens(tx, { status: ["PLANEJADA", "APROVADA", "PENDENTE_FALTA", "CONCLUIDA"], de: hoje, ate: hoje }),
    tx.stockMovement.findMany({ orderBy: { createdAt: "desc" }, take: 12, include: { item: true, location: true } }),
    tx.stockCount.count({ where: { status: { in: ["ABERTA", "EM_REVISAO"] } } }),
    tx.stockPurchaseOrder.count({ where: { status: { in: ["PEDIDO", "PARCIAL"] }, expectedAt: { lt: hoje } } }),
    tx.stockLot.count({ where: { expiresAt: { lte: new Date(hoje.getTime() + 7 * 86400000) }, status: "UTIL", item: { active: true } } }),
  ]);
  const users = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(recentes.map((r) => r.userId).filter((x): x is string => !!x))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  return {
    dia: isoDia(hoje),
    reposicao: alertas.slice(0, 12), totalAlertas: alertas.length, zerados: alertas.filter((a) => a.zerado).length,
    producaoDeHoje: producao,
    eventos: recentes.map((m) => ({ id: m.id, item: m.item.name, unidade: m.item.unit, quantity: m.quantity.toString(), kind: m.kind, motivo: ROTULO_MOTIVO[m.reason ?? ""] ?? m.reason, local: m.location.name, quando: m.createdAt.toISOString(), usuario: m.userId ? users.get(m.userId) ?? "?" : "sistema" })),
    contagensAbertas: abertas, pedidosAtrasados: atrasados, lotesVencendo: aVencer,
  };
}
