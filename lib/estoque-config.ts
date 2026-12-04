import { logAudit } from "@/lib/audit";
import { erro, type Tx } from "@/lib/estoque-core";

/** Configurações do Estoque (a Administração muda; o resto do sistema só lê). */
export type ConfigEstoque = {
  diasAlertaValidade: number[]; // avisar quando faltar N dias (ou 0 = vence hoje)
  fechamentoHora: string; // HH:MM — depois disso, baixa diária sem fechamento vira pendência
  fechamentoDias: number[]; // 0 = domingo … 6 = sábado
  limitePerdaCents: number; // perda acima disso espera aprovação
  aumentoPrecoPct: number; // avisar quando o preço sobe mais que isso
  limiteAjusteInventarioCents: number; // ajuste de contagem acima disso exige aprovação (sempre exige do Gestor; reservado)
};

export const CONFIG_PADRAO: ConfigEstoque = {
  diasAlertaValidade: [30, 15, 7, 3, 1, 0],
  fechamentoHora: "18:00",
  fechamentoDias: [0, 1, 2, 3, 4, 5, 6],
  limitePerdaCents: 10000,
  aumentoPrecoPct: 10,
  limiteAjusteInventarioCents: 0,
};

export async function lerConfig(tx: Tx): Promise<ConfigEstoque> {
  const linhas = await tx.stockSetting.findMany();
  const cfg: Record<string, unknown> = { ...CONFIG_PADRAO };
  for (const l of linhas) if (l.key in CONFIG_PADRAO) cfg[l.key] = l.value;
  return cfg as ConfigEstoque;
}

export function validarConfig(p: Partial<ConfigEstoque>): Partial<ConfigEstoque> {
  const out: Partial<ConfigEstoque> = {};
  if (p.diasAlertaValidade !== undefined) {
    const d = [...new Set(p.diasAlertaValidade.map(Number))];
    if (!d.length || d.some((x) => !Number.isInteger(x) || x < 0 || x > 365)) throw erro("CONFIG_INVALIDA", "Dias de aviso de validade: use números inteiros de 0 a 365.");
    out.diasAlertaValidade = d.sort((a, b) => b - a);
  }
  if (p.fechamentoHora !== undefined) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(p.fechamentoHora)) throw erro("CONFIG_INVALIDA", "Horário de fechamento inválido (use HH:MM).");
    out.fechamentoHora = p.fechamentoHora;
  }
  if (p.fechamentoDias !== undefined) {
    const d = [...new Set(p.fechamentoDias.map(Number))];
    if (d.some((x) => !Number.isInteger(x) || x < 0 || x > 6)) throw erro("CONFIG_INVALIDA", "Dias de fechamento inválidos.");
    out.fechamentoDias = d.sort();
  }
  if (p.limitePerdaCents !== undefined) {
    if (!Number.isInteger(p.limitePerdaCents) || p.limitePerdaCents < 0) throw erro("CONFIG_INVALIDA", "Limite de perda inválido.");
    out.limitePerdaCents = p.limitePerdaCents;
  }
  if (p.aumentoPrecoPct !== undefined) {
    if (!Number.isFinite(p.aumentoPrecoPct) || p.aumentoPrecoPct < 1 || p.aumentoPrecoPct > 500) throw erro("CONFIG_INVALIDA", "Aumento de preço: use um percentual entre 1 e 500.");
    out.aumentoPrecoPct = p.aumentoPrecoPct;
  }
  return out;
}

export async function salvarConfig(tx: Tx, userId: string, patch: Partial<ConfigEstoque>) {
  const v = validarConfig(patch);
  for (const [key, value] of Object.entries(v)) {
    await tx.stockSetting.upsert({ where: { key }, update: { value: value as never, updatedById: userId }, create: { key, value: value as never, updatedById: userId } });
  }
  await logAudit(tx, { actorId: userId, action: "ESTOQUE_CONFIG_ALTERADA", targetType: "StockSetting", targetId: "config", metadata: v as never });
  return lerConfig(tx);
}
