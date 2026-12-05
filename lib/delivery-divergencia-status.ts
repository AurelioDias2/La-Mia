// Regra pura (sem banco) pra não criar import circular com delivery-fechamento.
export type DivergenciaStatus = "NENHUMA" | "PENDENTE" | "APROVADA" | "MANTIDA" | "AJUSTADA";

/**
 * Status da divergência depois que o fechamento foi (re)calculado: sem diferença → nenhuma; com diferença nova ou diferente
 * da que a Administração já decidiu → volta pra PENDENTE (a decisão antiga valia pra outra conta).
 */
export function statusDaDivergencia(atual: DivergenciaStatus, divergenciaAntesCents: number, divergenciaDepoisCents: number): DivergenciaStatus {
  if (divergenciaDepoisCents === 0) return "NENHUMA";
  if (divergenciaDepoisCents !== divergenciaAntesCents || atual === "NENHUMA") return "PENDENTE";
  return atual;
}
