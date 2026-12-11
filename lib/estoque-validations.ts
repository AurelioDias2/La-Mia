import { z } from "zod";
import { zDia, zQtd, zQtdOpc, zUnidade } from "@/lib/estoque-http";
import { parseBRL } from "@/lib/money";
import { lerQuantidade } from "@/lib/estoque-unidades";
const lerQtdTxt = (v: string | number) => lerQuantidade(v)?.toString() ?? null;

const TIPOS = z.enum(["INGREDIENTE", "EMBALAGEM", "MERCADORIA", "PRODUTO_FABRICADO"]);
export const centavos = z.union([z.string(), z.number(), z.null()]).optional().transform((v, ctx) => {
  if (v === null || v === undefined || v === "") return null;
  const c = typeof v === "number" ? Math.round(v * 100) : parseBRL(String(v));
  if (c === null) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Valor em reais inválido." }); return z.NEVER; }
  return c;
});
const emb = z.object({ name: z.string().trim().min(1), quantity: zQtd });

export const itemSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do item."),
  type: TIPOS, unit: zUnidade,
  category: z.string().trim().optional().nullable(),
  aliases: z.array(z.string()).default([]),
  codigos: z.array(z.object({ code: z.string().trim().min(1), kind: z.string().optional() })).default([]),
  costCents: centavos, minQty: zQtdOpc, targetQty: zQtdOpc, safetyQty: zQtdOpc,
  controlled: z.boolean().optional(), trackLots: z.boolean().optional(),
  supplierId: z.string().optional().nullable(),
  packagings: z.array(emb).default([]),
  variantOfId: z.string().optional().nullable(),
  subcategory: z.string().trim().optional().nullable(), brand: z.string().trim().optional().nullable(), description: z.string().trim().optional().nullable(), notes: z.string().trim().optional().nullable(),
  storageCondition: z.string().trim().optional().nullable(), shelfLifeAfterOpeningDays: z.number().int().min(1).max(3650).optional().nullable(),
  maxQty: zQtdOpc, criticalQty: zQtdOpc, leadTimeDays: z.number().int().min(0).max(365).optional().nullable(), defaultLocationId: z.string().optional().nullable(), permitirNomeIgual: z.boolean().optional(),
  saldoInicial: z.object({ quantity: zQtd, locationId: z.string().optional().nullable(), lotCode: z.string().optional().nullable(), expiresAt: zDia.optional().nullable() }).optional().nullable(),
});
export const itemEdicaoSchema = z.object({
  name: z.string().trim().min(2).optional(), type: TIPOS.optional(), unit: zUnidade.optional(), category: z.string().trim().optional().nullable(),
  aliases: z.array(z.string()).optional(), costCents: centavos.optional(), minQty: zQtdOpc.optional(), targetQty: zQtdOpc.optional(), safetyQty: zQtdOpc.optional(),
  controlled: z.boolean().optional(), trackLots: z.boolean().optional(), active: z.boolean().optional(), supplierId: z.string().optional().nullable(), packagings: z.array(emb).optional(),
  subcategory: z.string().trim().optional().nullable(), brand: z.string().trim().optional().nullable(), description: z.string().trim().optional().nullable(), notes: z.string().trim().optional().nullable(),
  storageCondition: z.string().trim().optional().nullable(), shelfLifeAfterOpeningDays: z.number().int().min(1).max(3650).optional().nullable(),
  maxQty: zQtdOpc.optional(), criticalQty: zQtdOpc.optional(), leadTimeDays: z.number().int().min(0).max(365).optional().nullable(), defaultLocationId: z.string().optional().nullable(),
});
export const codigoSchema = z.object({ code: z.string().trim().min(1, "Digite ou leia o código."), kind: z.string().optional() });

const linhaEntrada = z.object({ itemId: z.string().min(1), quantity: zQtd, unit: zUnidade.optional(), costCents: centavos, lotCode: z.string().trim().optional().nullable(), expiresAt: zDia.optional().nullable(), loteStatus: z.enum(["UTIL", "QUARENTENA"]).optional(), note: z.string().optional().nullable() });
export const entradaSchema = z.object({ chave: z.string().min(8, "Falta a chave do envio."), locationId: z.string().optional().nullable(), origin: z.string().trim().optional().nullable(), dia: zDia.optional().nullable(), linhas: z.array(linhaEntrada).min(1, "Informe pelo menos um item.") });
const linhaSaida = z.object({ itemId: z.string().min(1), quantity: zQtd, unit: zUnidade.optional(), lotId: z.string().optional().nullable(), note: z.string().optional().nullable() });
export const saidaSchema = z.object({ chave: z.string().min(8), locationId: z.string().optional().nullable(), reason: z.string().min(1, "Escolha o motivo da saída."), destination: z.string().trim().optional().nullable(), note: z.string().optional().nullable(), dia: zDia.optional().nullable(), linhas: z.array(linhaSaida).min(1, "Informe pelo menos um item.") });
export const devolucaoSchema = z.object({ chave: z.string().min(8), itemId: z.string().min(1), quantity: zQtd, note: z.string().optional().nullable(), locationId: z.string().optional().nullable() });
export const transferenciaSchema = z.object({ chave: z.string().min(8), origemId: z.string().min(1), destinoId: z.string().min(1), itemId: z.string().min(1), quantity: zQtd, unit: zUnidade.optional(), note: z.string().optional().nullable() });
export const preverSchema = z.object({ linhas: z.array(z.object({ itemId: z.string(), quantity: zQtd, locationId: z.string().optional().nullable() })).min(1) });
export const estornoSchema = z.object({ movementId: z.string().min(1), motivo: z.string().trim().min(3, "Explique o motivo do estorno.") });
export const baixaSchema = z.object({ chave: z.string().min(8), dia: zDia.optional().nullable(), locationId: z.string().optional().nullable(), permitirRepetir: z.boolean().optional(), linhas: z.array(linhaSaida.omit({ lotId: true })).min(1, "Informe pelo menos um item.") });
export const reabrirBaixaSchema = z.object({ dia: zDia, motivo: z.string().trim().min(3, "Explique o motivo."), locationId: z.string().optional().nullable() });
export const semConsumoSchema = z.object({ dia: zDia.optional().nullable(), locationId: z.string().optional().nullable(), nota: z.string().trim().optional().nullable() });
export const rascunhoSchema = z.object({ kind: z.enum(["BAIXA_DIARIA"]), scope: z.string().min(1).max(120), payload: z.unknown() });

export const localSchema = z.object({ id: z.string().optional(), name: z.string().trim().min(2, "Informe o nome do local."), active: z.boolean().optional(), parentId: z.string().optional().nullable(), isSector: z.boolean().optional() });
export const fornecedorSchema = z.object({ id: z.string().optional().nullable(), name: z.string().trim().min(2, "Informe o nome do fornecedor."), contact: z.string().optional().nullable(), phone: z.string().optional().nullable(), email: z.string().optional().nullable(), notes: z.string().optional().nullable(), leadTimeDays: z.number().int().min(0).max(120).optional(), active: z.boolean().optional() });
export const vinculoSchema = z.object({ supplierId: z.string().min(1), itemId: z.string().min(1), priceCents: centavos, leadTimeDays: z.number().int().min(0).optional().nullable(), packagingId: z.string().optional().nullable(), minOrderQty: zQtdOpc, preferred: z.boolean().optional() });

const linhaReceita = z.object({ itemId: z.string().min(1), quantity: zQtd });
export const receitaSchema = z.object({ produtoId: z.string().min(1, "Escolha o produto final."), nome: z.string().trim().optional().nullable(), rendimento: zQtd, linhas: z.array(linhaReceita).min(1, "A receita precisa de insumos.") });
export const receitaEdicaoSchema = z.object({ nome: z.string().trim().optional().nullable(), rendimento: zQtd, linhas: z.array(linhaReceita).min(1), ativa: z.boolean().optional() });
export const simularSchema = z.object({ recipeId: z.string().min(1), batches: z.number().int().min(1, "Informe quantas receitas."), locationId: z.string().optional().nullable() });
export const ordemSchema = z.object({ chave: z.string().min(8), recipeId: z.string().min(1), batches: z.number().int().min(1), locationId: z.string().optional().nullable(), plannedFor: zDia.optional().nullable(), note: z.string().optional().nullable() });
export const ordemAcaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("aprovar") }),
  z.object({ acao: z.literal("cancelar") }),
  z.object({ acao: z.literal("estornar"), motivo: z.string().trim().min(3, "Explique o motivo do estorno.") }),
  z.object({ acao: z.literal("concluir"), rendimentoReal: zQtd, consumos: z.array(z.object({ itemId: z.string(), quantity: zQtd, lotId: z.string().optional().nullable() })).optional(), motivoDiferenca: z.string().optional().nullable(), validade: zDia.optional().nullable(), loteCodigo: z.string().optional().nullable() }),
]);

const linhaPedido = z.object({ itemId: z.string().min(1), quantity: zQtdOpc, pacotes: zQtdOpc, packagingId: z.string().optional().nullable(), unitCostCents: centavos });
export const pedidoSchema = z.object({ supplierId: z.string().min(1, "Escolha o fornecedor."), expectedAt: zDia.optional().nullable(), notes: z.string().optional().nullable(), linhas: z.array(linhaPedido).min(1, "Coloque pelo menos um item.") });
export const pedidoAcaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("enviar") }),
  z.object({ acao: z.literal("cancelar") }),
  z.object({ acao: z.literal("receber"), chave: z.string().min(8), locationId: z.string().optional().nullable(), linhas: z.array(z.object({ lineId: z.string(), quantity: zQtdOpc, pacotes: zQtdOpc, costCents: centavos, lotCode: z.string().optional().nullable(), expiresAt: zDia.optional().nullable() })).min(1) }),
]);

export const contagemSchema = z.object({
  locationId: z.string().optional().nullable(), category: z.string().trim().optional().nullable(),
  blind: z.boolean().optional(), kind: z.enum(["GERAL", "PARCIAL", "ROTATIVA"]).optional(), itemIds: z.array(z.string()).max(500).optional().nullable(), quantidade: z.number().int().min(1).max(200).optional().nullable(),
});
export const contagemAcaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("contar"), itemId: z.string(), quantity: zQtd }),
  z.object({ acao: z.literal("aplicar"), aprovar: z.array(z.string()).min(1, "Marque as diferenças que você aprova."), encerrar: z.boolean().optional() }),
  z.object({ acao: z.literal("recontar"), itemIds: z.array(z.string()).min(1, "Marque quais itens precisam ser contados de novo.") }),
  z.object({ acao: z.literal("encerrar") }),
  z.object({ acao: z.literal("cancelar") }),
]);
export const acessoSchema = z.object({ nome: z.string().trim().max(40).optional().nullable(), usuario: z.string().trim().max(30).optional().nullable(), senha: z.string().max(72).optional().nullable(), level: z.enum(["OPERADOR", "PRODUCAO", "GESTOR"]).default("OPERADOR") });
export const acessoEdicaoSchema = z.object({ userId: z.string().min(1), stockAccess: z.enum(["OPERADOR", "PRODUCAO", "GESTOR"]).nullable().optional(), status: z.enum(["ATIVO", "INATIVO"]).optional(), novaSenha: z.boolean().optional() });

// --- Estoque v2 ---
export const configSchema = z.object({
  diasAlertaValidade: z.array(z.number().int()).optional(), fechamentoHora: z.string().optional(), fechamentoDias: z.array(z.number().int()).optional(),
  limitePerdaCents: centavos.optional().transform((v) => (v === null ? undefined : v)), aumentoPrecoPct: z.number().optional(),
});
export const perdaSchema = z.object({
  chave: z.string().min(8), itemId: z.string().min(1, "Escolha o item."), quantity: zQtd, unit: zUnidade.optional(), reason: z.string().min(1, "Escolha o motivo da perda."), note: z.string().trim().optional().nullable(),
  lotId: z.string().optional().nullable(), locationId: z.string().optional().nullable(), dia: zDia.optional().nullable(), photoBase64: z.string().optional().nullable(), photoMime: z.string().optional().nullable(),
});
export const perdaAcaoSchema = z.object({ aprovar: z.boolean(), nota: z.string().trim().optional().nullable() });
export const correcaoPedidoSchema = z.object({ movementId: z.string().min(1), correctQty: zQtd, reason: z.string().trim().min(3, "Explique o motivo da correção."), observation: z.string().trim().optional().nullable() });
export const correcaoAcaoSchema = z.object({ aprovar: z.boolean(), nota: z.string().trim().optional().nullable() });
export const abrirEmbalagemSchema = z.object({ chave: z.string().min(8), lotId: z.string().min(1), quantity: zQtd, locationId: z.string().optional().nullable(), dias: z.number().int().min(1).optional().nullable() });
export const lotesNotaSchema = z.array(z.object({ code: z.string().trim(), expiresAt: z.string(), quantity: z.union([z.string(), z.number()]).transform(String), manufacturedAt: z.string().optional().nullable() }));
export const notaEdicaoSchema = z.object({
  cabecalho: z.object({ supplierName: z.string().optional().nullable(), supplierCnpj: z.string().optional().nullable(), number: z.string().optional().nullable(), series: z.string().optional().nullable(), issuedAt: zDia.optional().nullable(), totalCents: centavos.optional(), note: z.string().optional().nullable(), locationId: z.string().optional().nullable() }).optional(),
  linhas: z.array(z.object({
    id: z.string().optional(), description: z.string().optional(), itemId: z.string().optional().nullable(), receivedQty: z.union([z.string(), z.number(), z.null()]).optional().transform((v) => (v === undefined ? undefined : v === null || v === "" ? null : (lerQtdTxt(v)))),
    checked: z.boolean().optional(), lots: lotesNotaSchema.optional(), divergenceNote: z.string().optional().nullable(), quantity: z.union([z.string(), z.number()]).optional().transform((v) => (v === undefined ? undefined : lerQtdTxt(v) ?? "0")),
    unit: z.string().optional().nullable(), unitPriceCents: centavos.optional(), totalCents: centavos.optional(), ean: z.string().optional().nullable(), supplierCode: z.string().optional().nullable(),
  })).optional(),
});
export const notaAcaoSchema = z.discriminatedUnion("acao", [z.object({ acao: z.literal("efetivar") }), z.object({ acao: z.literal("cancelar"), motivo: z.string().trim().min(3, "Explique o motivo de cancelar.") })]);
export const etiquetaSchema = z.object({ itemId: z.string().min(1), lotId: z.string().optional().nullable() });

// --- Estoque P2/P3: transferências e cotações ---
export const pedidoTransferenciaSchema = z.object({
  fromLocationId: z.string().min(1, "Escolha a origem."), toLocationId: z.string().min(1, "Escolha o destino."), note: z.string().trim().optional().nullable(),
  linhas: z.array(z.object({ itemId: z.string().min(1), quantity: zQtd, unit: zUnidade.optional().nullable() })).min(1, "Escolha pelo menos um item.").max(100),
});
export const transferenciaAcaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("enviar"), ajustes: z.array(z.object({ lineId: z.string(), quantity: zQtd })).optional() }),
  z.object({ acao: z.literal("receber"), recebidos: z.array(z.object({ lineId: z.string(), quantity: zQtd })).min(1), note: z.string().trim().optional().nullable() }),
  z.object({ acao: z.literal("recusar"), motivo: z.string().trim().min(3, "Diga o motivo da recusa.") }),
  z.object({ acao: z.literal("cancelar") }),
]);
export const cotacaoSchema = z.object({
  title: z.string().trim().max(80).optional().nullable(), note: z.string().trim().optional().nullable(),
  itens: z.array(z.object({ itemId: z.string().min(1), quantity: zQtd })).min(1, "Escolha pelo menos um item.").max(100),
});
export const cotacaoAcaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("oferta"), itemId: z.string().min(1), supplierId: z.string().min(1, "Escolha o fornecedor."), preco: centavos, leadTimeDays: z.number().int().min(0).max(365).optional().nullable(), note: z.string().trim().optional().nullable() }),
  z.object({ acao: z.literal("remover-oferta"), itemId: z.string().min(1), supplierId: z.string().min(1) }),
  z.object({ acao: z.literal("escolher"), itemId: z.string().min(1), supplierId: z.string().nullable() }),
  z.object({ acao: z.literal("gerar-pedidos") }),
  z.object({ acao: z.literal("cancelar") }),
]);

// Solicitações (excluir/adicionar com motivo)
export const solicitacaoSchema = z.object({
  kind: z.enum(["EXCLUIR_ITEM", "EXCLUIR_LOCAL", "EXCLUIR_FORNECEDOR", "EXCLUIR_RECEITA", "EXCLUIR_PEDIDO", "EXCLUIR_COTACAO", "EXCLUIR_NOTA", "EXCLUIR_INVENTARIO", "EXCLUIR_TRANSFERENCIA", "EXCLUIR_PRODUCAO", "EXCLUIR_PERDA", "ADICIONAR_LOCAL", "ADICIONAR_FORNECEDOR", "OUTRO"]),
  targetId: z.string().optional().nullable(),
  payload: z.object({ name: z.string().trim().max(120).optional(), contact: z.string().trim().max(120).optional().nullable(), phone: z.string().trim().max(60).optional().nullable(), email: z.string().trim().max(120).optional().nullable(), leadTimeDays: z.number().int().min(0).max(120).optional(), texto: z.string().trim().max(1000).optional(), modo: z.enum(["APAGAR_TUDO", "DESATIVAR"]).optional() }).optional().nullable(),
  reason: z.string().trim().min(3, "Explique o motivo (pelo menos uma frase curta).").max(1000),
});
export const solicitacaoAcaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("resolver"), aprovar: z.boolean(), nota: z.string().trim().optional().nullable(), modo: z.enum(["APAGAR_TUDO", "DESATIVAR"]).optional().nullable() }),
  z.object({ acao: z.literal("cancelar") }),
]);

/** Ajuste de quantidade pela Administração: informa o total CERTO (o sistema calcula a diferença). */
export const ajusteQuantidadeSchema = z.object({ locationId: z.string().optional().nullable(), novaQuantidade: zQtd, motivo: z.string().trim().min(3, "Explique o motivo do ajuste.") });

export const destinoSchema = z.object({ id: z.string().optional(), name: z.string().trim().min(2, "Informe o nome do destino."), active: z.boolean().optional() });
