import { dataOperacional, isoDia, ROTULO_MOTIVO, type Tx } from "@/lib/estoque-core";
import { listarAlertas } from "@/lib/estoque-compras";
import { pendenciasDeFechamento } from "@/lib/estoque-baixa";
import { consultarEstoque, lotesAVencer } from "@/lib/estoque-situacao";
import { listarOrdens } from "@/lib/estoque-producao";

/** Tela inicial: o que precisa de atenção hoje (reposição), produção do dia e o que aconteceu por último. */
export async function dadosDoInicio(tx: Tx) {
  const hoje = dataOperacional();
  const [alertas, producao, recentes, abertas, atrasados, aVencer, baixasPendentes, notasPendentes, atencao] = await Promise.all([
    listarAlertas(tx),
    listarOrdens(tx, { status: ["PLANEJADA", "APROVADA", "PENDENTE_FALTA", "CONCLUIDA"], de: hoje, ate: hoje }),
    tx.stockMovement.findMany({ orderBy: { createdAt: "desc" }, take: 12, include: { item: true, location: true } }),
    tx.stockCount.count({ where: { status: { in: ["ABERTA", "EM_REVISAO"] } } }),
    tx.stockPurchaseOrder.count({ where: { status: { in: ["PEDIDO", "PARCIAL"] }, expectedAt: { lt: hoje } } }),
    lotesAVencer(tx, 7),
    pendenciasDeFechamento(tx, 7),
    tx.stockInvoice.count({ where: { status: { in: ["RASCUNHO", "EM_CONFERENCIA"] } } }),
    consultarEstoque(tx, { situacao: "ATENCAO" }, false),
  ]);
  const users = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(recentes.map((r) => r.userId).filter((x): x is string => !!x))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  return {
    dia: isoDia(hoje),
    reposicao: alertas.slice(0, 12), totalAlertas: alertas.length, zerados: alertas.filter((a) => a.zerado).length,
    producaoDeHoje: producao,
    eventos: recentes.map((m) => ({ id: m.id, item: m.item.name, unidade: m.item.unit, quantity: m.quantity.toString(), kind: m.kind, motivo: ROTULO_MOTIVO[m.reason ?? ""] ?? m.reason, local: m.location.name, quando: m.createdAt.toISOString(), usuario: m.userId ? users.get(m.userId) ?? "?" : "sistema" })),
    contagensAbertas: abertas, pedidosAtrasados: atrasados, lotesVencendo: aVencer.length, validades: aVencer.slice(0, 8),
    baixasPendentes, notasPendentes, atencao: atencao.slice(0, 10).map((l) => ({ itemId: l.id, nome: l.name, situacao: l.situacao, disponivel: l.disponivel, unidade: l.unit })),
  };
}
