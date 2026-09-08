export const DIAS_SEMANA_LABEL = [
  "Domingo",
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado",
];

/** "2026-09-09" -> "09/09 (segunda-feira)" — pra deixar claro em que dia da semana cada folga cai. */
export function formatarDataComDiaSemana(iso: string): string {
  const [, mes, dia] = iso.split("-");
  const weekday = new Date(`${iso}T00:00:00.000Z`).getUTCDay();
  return `${dia}/${mes} (${DIAS_SEMANA_LABEL[weekday].toLowerCase()})`;
}
