import { z } from "zod";

export const motoboySchema = z.object({
  fullName: z.string().trim().min(2, "Informe o nome do motoboy."),
  nickname: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  modality: z.enum(["FIXO", "EXTRA"]).default("FIXO"),
  notes: z.string().trim().optional().nullable(),
  pixKeyType: z.enum(["CPF", "CNPJ", "TELEFONE", "EMAIL", "ALEATORIA"]).optional().nullable(),
  pixKey: z.string().trim().optional().nullable(),
  pixHolderName: z.string().trim().optional().nullable(),
});
export const motoboyEdicaoSchema = motoboySchema.partial().extend({ active: z.boolean().optional() });

// Taxa chega como texto digitado ("8,50") e é convertida pra centavos na rota.
export const bairroSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do bairro."),
  aliases: z.array(z.string()).default([]),
  fee: z.string().min(1, "Informe a taxa interna."),
});
export const bairroEdicaoSchema = z.object({
  name: z.string().trim().min(2).optional(),
  aliases: z.array(z.string()).optional(),
  fee: z.string().optional(),
  active: z.boolean().optional(),
});

export const abrirExpedienteSchema = z.object({
  openedByName: z.string().trim().min(2, "Escreva o nome do atendente que está abrindo o caixa.").max(80),
  openingCash: z.string().min(1, "Informe o valor inicial do caixa."),
  evidenceId: z.string().min(1, "A foto do dinheiro do caixa é obrigatória."),
  motoboyIds: z.array(z.string()).default([]),
  notes: z.string().optional().nullable(),
  divergenceNote: z.string().optional().nullable(),
});

export const movimentoSchema = z.object({
  kind: z.enum(["ENTRADA", "SAIDA"]),
  category: z.string().min(1),
  amount: z.string().min(1, "Informe o valor."),
  party: z.string().default(""),
  reason: z.string().default(""),
  motoboyId: z.string().optional().nullable(),
  orderRef: z.string().optional().nullable(),
  evidenceId: z.string().optional().nullable(),
});
export const motivoSchema = z.object({ reason: z.string().default("") });
export const fecharCaixaSchema = z.object({
  counted: z.string().min(1, "Informe o dinheiro contado."),
  evidenceId: z.string().optional().nullable(),
  divergenceReason: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});
export const maquininhaSchema = z.object({
  label: z.string().trim().min(2, "Dê um apelido pra maquininha."),
  operator: z.string().optional().nullable(),
  serialNumber: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});
export const maquininhaEdicaoSchema = maquininhaSchema.partial().extend({ active: z.boolean().optional() });
export const entregarSchema = z.object({ motoboyId: z.string().min(1, "Escolha o motoboy.") });

const centavosOpcional = z.string().optional().nullable();
export const pedidoSchema = z.object({
  motoboyId: z.string().min(1, "Escolha o motoboy."),
  routeId: z.string().optional().nullable(),
  source: z.enum(["IFOOD", "MANUAL"]),
  evidenceId: z.string().optional().nullable(),
  orderNumber: z.string().optional().nullable(),
  customerName: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  dateTime: z.string().optional().nullable(),
  neighborhoodId: z.string().optional().nullable(),
  neighborhoodRaw: z.string().optional().nullable(),
  ifoodFee: centavosOpcional, // texto digitado ("10,00")
  typedFee: centavosOpcional, // manual ou provisória
  manualReason: z.string().optional().nullable(),
  alreadyInOwnSite: z.boolean().optional(),
  notes: z.string().optional().nullable(),
});
export const lerComandaSchema = z.object({ evidenceId: z.string().min(1), texto: z.string().max(20000).optional() });
export const novaRotaSchema = z.object({ motoboyId: z.string().min(1, "Escolha o motoboy.") });
export const aprovarSchema = z.object({ note: z.string().optional().nullable() });

export const reenvioSchema = z.object({
  origin: z.enum(["IFOOD", "SITE_PROPRIO", "MANUAL"], { errorMap: () => ({ message: "Escolha a origem do pedido." }) }),
  originalOrderNumber: z.string().optional().nullable(),
  customerName: z.string().optional().nullable(),
  motoboyId: z.string().min(1, "Escolha o motoboy do reenvio."),
  originalMotoboyId: z.string().optional().nullable(),
  routeId: z.string().optional().nullable(),
  errorType: z.string().min(1, "Escolha o tipo de erro."),
  description: z.string().default(""),
  sector: z.string().optional().nullable(),
  involvedName: z.string().optional().nullable(),
  evidenceId: z.string().optional().nullable(),
  comandaDeliveryFee: z.string().optional().nullable(),
  reentregaFee: z.string().optional().nullable(),
  returnFee: z.string().optional().nullable(),
  returnMotoboyId: z.string().optional().nullable(),
  otherExpense: z.string().optional().nullable(),
  otherExpenseNote: z.string().optional().nullable(),
  products: z
    .array(
      z.object({
        name: z.string(),
        qtyAffected: z.number(),
        qtyResent: z.number().optional(),
        qtyReturned: z.number().optional(),
        qtyLost: z.number().optional(),
        unitPrice: z.string().optional().nullable(),
        destination: z.string().optional().nullable(),
      })
    )
    .default([]),
});
export const responsabilidadeSchema = z.object({ status: z.string() });
export const retornoSchema = z.object({
  motoboyId: z.string().min(1, "Escolha o motoboy."),
  orderNumber: z.string().optional().nullable(),
  origin: z.string().optional().nullable(),
  neighborhoodRaw: z.string().optional().nullable(),
  reason: z.string().min(1, "Escolha o motivo do retorno."),
  description: z.string().default(""),
  amount: z.string().optional().nullable(),
  involvedName: z.string().optional().nullable(),
  incidentId: z.string().optional().nullable(),
  evidenceId: z.string().optional().nullable(),
});
export const taxaExtraSchema = z.object({
  motoboyId: z.string().min(1, "Escolha o motoboy."),
  orderRef: z.string().optional().nullable(),
  reason: z.string().min(1, "Escolha o motivo da cobrança."),
  description: z.string().default(""),
  requested: z.string().optional().nullable(),
  registered: z.string().optional().nullable(),
  evidenceId: z.string().optional().nullable(),
});

export const fechamentoMotoboySchema = z.object({
  motoboyId: z.string().min(1, "Escolha o motoboy."),
  siteCount: z.coerce.number().int("Quantidade inválida.").min(0, "Quantidade inválida.").default(0),
  siteFees: z.string().default(""),
  siteReportEvidenceId: z.string().optional().nullable(),
  semEntregasSite: z.boolean().optional(),
  cardTotal: z.string().optional().nullable(),
  cardReportEvidenceId: z.string().optional().nullable(),
  reported: z.string().min(1, "Informe quanto o motoboy diz ter a receber."),
  divergenceReason: z.string().optional().nullable(),
  cashHanded: z.string().optional().nullable(),
  cashEvidenceId: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

const DATA = /^\d{4}-\d{2}-\d{2}$/;
export const pagamentoSchema = z.object({
  motoboyId: z.string().min(1, "Escolha o motoboy."),
  kind: z.enum(["PAGAMENTO", "ADIANTAMENTO"]),
  cycle: z.enum(["SEG_QUI", "SEX_DOM", "SEMANA", "PERSONALIZADO"]),
  ref: z.string().regex(DATA).optional().nullable(),
  de: z.string().regex(DATA).optional().nullable(),
  ate: z.string().regex(DATA).optional().nullable(),
  amount: z.string().min(1, "Informe o valor."),
  method: z.enum(["PIX", "DINHEIRO"]),
  evidenceId: z.string().optional().nullable(),
  note: z.string().optional().nullable(),
  confirmarDuplicado: z.boolean().optional(),
});

export const solicitacaoSchema = z.object({
  kind: z.enum(["CANCELAR_PEDIDO", "TROCAR_MOTOBOY", "ALTERAR_TAXA", "CORRIGIR_SITE", "ESTORNAR_MOVIMENTO", "CANCELAR_REENVIO", "CANCELAR_RETORNO", "CANCELAR_TAXA_EXTRA", "CANCELAR_RECLAMACAO", "ADICIONAL_MOTOBOY", "OUTRO"]),
  targetId: z.string().optional().nullable(),
  message: z.string().default(""),
  summary: z.string().optional().nullable(),
  requested: z.string().optional().nullable(), // ALTERAR_TAXA / CORRIGIR_SITE: valor certo (ex: "8,00")
  requestedCount: z.number().int().min(0).optional().nullable(), // CORRIGIR_SITE: quantidade certa de entregas do site
  evidenceId: z.string().optional().nullable(), // ADICIONAL_MOTOBOY: foto/comprovante
  extraReason: z.string().optional().nullable(), // ADICIONAL_MOTOBOY: motivo
  orderRef: z.string().optional().nullable(), // ADICIONAL_MOTOBOY: pedido relacionado
  newMotoboyId: z.string().optional().nullable(), // TROCAR_MOTOBOY: motoboy certo
});
export const extraDirecaoSchema = z.object({
  motoboyId: z.string().min(1, "Escolha o motoboy."),
  reason: z.string().min(1, "Escolha o motivo."),
  amount: z.string().min(1, "Informe o valor."),
  orderRef: z.string().optional().nullable(),
  description: z.string().trim().min(3, "Escreva a justificativa."),
  evidenceId: z.string().optional().nullable(),
});
export const trocarMotoboySchema = z.object({ motoboyId: z.string().min(1, "Escolha o motoboy certo."), reason: z.string().optional().nullable() });
export const alterarValorSchema = z.object({ value: z.string().min(1, "Digite o novo valor."), reason: z.string().optional().nullable() });
export const extratoSchema = z.object({ cardTotal: z.string().min(1, "Digite o total do extrato."), evidenceId: z.string().min(1, "A foto do extrato é obrigatória.") });
export const decisaoSchema = z.object({ decisao: z.enum(["APROVAR", "RECUSAR"]), note: z.string().optional().nullable(), value: z.string().optional().nullable() /* ADICIONAL_MOTOBOY: valor liberado, se a Administração mudar */ });

export const reenvioRapidoSchema = z.object({
  evidenceId: z.string().min(1, "A foto da comanda reimpressa é obrigatória."),
  motoboyId: z.string().min(1, "Escolha o motoboy do reenvio."),
  qtyWrong: z.coerce.number().int("Quantidade inválida.").min(1, "Informe quantos cookies foram errados."),
  reentregaFee: z.string().min(1, "Digite a taxa de entrega."),
  originalOrderId: z.string().optional().nullable(),
  origin: z.enum(["IFOOD", "SITE_PROPRIO", "MANUAL"]).optional().nullable(),
  originalOrderNumber: z.string().optional().nullable(),
  customerName: z.string().optional().nullable(),
  involvedName: z.string().optional().nullable(),
  sector: z.string().optional().nullable(),
});
export const ajusteSchema = z.object({ message: z.string().default("") });

export const reclamacaoSchema = z.object({
  type: z.string().min(1, "Escolha o tipo da reclamação."),
  description: z.string().default(""),
  customerName: z.string().optional().nullable(),
  orderNumber: z.string().optional().nullable(),
  evidenceId: z.string().optional().nullable(),
});
export const respostaReclamacaoSchema = z.object({
  resolution: z.string().min(1, "Diga se foi solucionado ou não."),
  customerMood: z.string().min(1, "Diga se o cliente ficou tranquilo ou chateado."),
  note: z.string().optional().nullable(),
});

// Pendências com motoboys (o que ficou em aberto: dinheiro, maquininha, comanda, prestar conta).
export const pendenciaSchema = z.object({
  motoboyId: z.string().min(1, "Escolha o motoboy."),
  kind: z.enum(["DINHEIRO", "MAQUININHA", "COMANDA", "PRESTAR_CONTA"], { errorMap: () => ({ message: "Escolha o que ficou em aberto." }) }),
  amount: z.string().optional().nullable(),
  orderRef: z.string().trim().optional().nullable(),
  note: z.string().trim().optional().nullable(),
});
export const pendenciaReceberSchema = z.object({ amount: z.string().min(1, "Informe quanto o motoboy entregou."), evidenceId: z.string().min(1, "Tire a foto do dinheiro.") });
export const pendenciaResolverSchema = z.object({ note: z.string().trim().optional().nullable() });
export const pendenciaBaixaSchema = z.object({ reason: z.string().trim().min(5, "Explique o motivo da baixa (ex.: descontado do pagamento).") });

export const ajusteTotalDiaSchema = z.object({
  motoboyId: z.string().min(1, "Escolha o motoboy."),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dia inválido."),
  total: z.string().min(1, "Digite o novo total do dia."),
  motivo: z.string().min(3, "Explique o motivo da mudança do valor."),
});
export const ajusteTotalDiaRemoverSchema = z.object({
  motoboyId: z.string().min(1, "Escolha o motoboy."),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dia inválido."),
  motivo: z.string().default(""),
});

export const decidirDivergenciaSchema = z.object({
  closingId: z.string().min(1, "Fechamento inválido."),
  decisao: z.enum(["APROVAR", "MANTER", "AJUSTAR"]),
  total: z.string().optional().nullable(),
  nota: z.string().optional().nullable(),
});
