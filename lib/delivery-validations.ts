import { z } from "zod";

export const motoboySchema = z.object({
  fullName: z.string().trim().min(3, "Informe o nome completo."),
  nickname: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  modality: z.enum(["FIXO", "EXTRA"]),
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
  openingCash: z.string().min(1, "Informe o valor inicial do caixa."),
  evidenceId: z.string().min(1, "A foto do dinheiro do caixa é obrigatória."),
  motoboyIds: z.array(z.string()).default([]),
  notes: z.string().optional().nullable(),
});
