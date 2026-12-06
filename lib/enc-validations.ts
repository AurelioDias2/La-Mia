import { z } from "zod";
import { lerHorario, normalizarTelefone } from "@/lib/enc-tempo";

const inteiro = z.number().int();
export const itemSchema = z.union([
  z.object({ kind: z.literal("PERSONALIZADO"), descricao: z.string().trim().min(2, "Descreva o item personalizado.").max(160), quantity: inteiro.min(1).max(5000), unitPriceCents: inteiro.min(0).max(10_000_000) }),
  z.object({ kind: z.literal("COOKAO"), sizeCm: inteiro, comboId: z.string().nullish(), massaId: z.string().nullish(), recheioId: z.string().nullish(), fruits: z.boolean().optional(), quantity: inteiro.min(1).max(50).optional() }),
  z.object({ kind: z.enum(["MINI", "COOKIE65"]), sabores: z.array(z.object({ saborId: z.string(), quantity: inteiro.min(0).max(5000) })).max(40), quantidadeTotalInformada: inteiro.nullish() }),
]);

/** "15:30" / "15h30" / minutos já prontos. Vazio = sem horário. */
export const horarioSchema = z.union([z.number().int().min(0).max(1439), z.string()]).nullish().transform((v, ctx) => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return v;
  const m = lerHorario(v);
  if (m === null) { ctx.addIssue({ code: "custom", message: "Horário inválido." }); return z.NEVER; }
  return m;
});

export const telefoneSchema = z.string().nullish().transform((v, ctx) => {
  if (!v || !v.trim()) return null;
  const n = normalizarTelefone(v);
  if (!n) { ctx.addIssue({ code: "custom", message: "Telefone inválido (informe DDD + número)." }); return z.NEVER; }
  return n;
});

export const dataIsoSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.").nullish();

export const novaEncomendaSchema = z.object({
  attendantName: z.string().trim().min(2, "Escreva o nome do atendente que pegou a encomenda.").max(80),
  itens: z.array(itemSchema).max(20),
  customerName: z.string().trim().max(120).nullish(),
  phone: telefoneSchema,
  dataIso: dataIsoSchema,
  horario: horarioSchema,
  modality: z.enum(["RETIRADA", "ENTREGA"]).optional(),
  notes: z.string().max(2000).nullish(),
  originalForm: z.string().max(10000).nullish(),
  aiExtraction: z.unknown().optional(),
  aiStatus: z.string().max(30).nullish(),
  informedTotalCents: inteiro.min(0).nullish(),
  ignorarDuplicidade: z.boolean().optional(),
  forcarRascunho: z.boolean().optional(),
  embalagem: z.string().trim().max(120).nullish(),
  /** só a dona/Administração: patrocínio, parceria ou pago direto à dona */
  especial: z.enum(["PATROCINIO", "PARCERIA", "PAGO_DIRETO_DONA"]).nullish(),
  /** no pago direto: quanto a dona recebeu (vazio = tudo) */
  especialPagoCents: inteiro.min(0).nullish(),
  /** a dona já entregou: dar baixa na hora (quem retirou) */
  darBaixa: z.string().trim().max(80).nullish(),
});

export const editarEncomendaSchema = z.object({
  versaoEsperada: inteiro,
  justificativa: z.string().max(500).nullish(),
  customerName: z.string().trim().max(120).nullish(),
  phone: telefoneSchema.optional(),
  dataIso: dataIsoSchema,
  horario: horarioSchema.optional(),
  notes: z.string().max(2000).nullish(),
  modality: z.enum(["RETIRADA", "ENTREGA"]).optional(),
  attendantName: z.string().trim().min(2, "Escreva o nome do atendente que pegou a encomenda.").max(80).optional(),
  embalagem: z.string().trim().max(120).nullish(),
  itens: z.array(itemSchema).max(20).optional(),
  informedTotalCents: inteiro.min(0).nullish(),
  deliveryInfo: z.unknown().optional(),
});

export const acaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("confirmar"), conferiuDisponibilidade: z.boolean().optional() }),
  z.object({ acao: z.literal("cancelar"), motivo: z.string().max(500) }),
  z.object({ acao: z.literal("producao"), status: z.enum(["AGUARDANDO", "EM_PRODUCAO", "PRONTA"]) }),
  z.object({ acao: z.literal("retirada"), quemRetirou: z.string().max(120), palavraChave: z.string().max(80).nullish() }),
  z.object({ acao: z.literal("autorizacao"), rule: z.enum(["DOMINGO", "HORARIO", "DATA_BLOQUEADA", "ANTECEDENCIA", "PRECO", "ENTREGA", "SALDO_RETIRADA", "ESTORNO", "OUTRA"]), justification: z.string().max(500), valueCents: inteiro.min(0).nullish() }),
  z.object({ acao: z.literal("contato"), template: z.string().max(40), result: z.string().max(20), note: z.string().max(500).nullish() }),
  z.object({ acao: z.literal("pagamento"), method: z.enum(["PIX", "CARTAO", "DINHEIRO"]), amountCents: inteiro.min(1), note: z.string().max(300).nullish() }),
  z.object({ acao: z.literal("estorno"), paymentId: z.string(), amountCents: inteiro.min(1), motivo: z.string().max(500), attachmentId: z.string() }),
]);
