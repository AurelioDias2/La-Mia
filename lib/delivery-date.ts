import { formatInTimeZone } from "date-fns-tz";

// Maranhão não tem horário de verão; America/Sao_Paulo tem o mesmo
// deslocamento (UTC-3) e é o fuso que o resto do sistema já assume.
export const FUSO_LOJA = "America/Sao_Paulo";

/**
 * Dia do expediente (meia-noite UTC da data LOCAL da loja). Usar o fuso da
 * loja — e não o do servidor, que na Vercel é UTC — evita que um expediente
 * aberto às 22h caia no dia seguinte.
 */
export function dataDoExpediente(agora: Date = new Date()): Date {
  const iso = formatInTimeZone(agora, FUSO_LOJA, "yyyy-MM-dd");
  return new Date(`${iso}T00:00:00.000Z`);
}
