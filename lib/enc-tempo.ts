// Datas e horários das Encomendas. A data de retirada é guardada como meia-noite UTC da data LOCAL da loja
// (mesmo padrão do Delivery); o horário, como minutos desde 00:00.

export const DIAS_SEMANA = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"] as const;

export const isoDe = (d: Date) => d.toISOString().slice(0, 10);
export const dataDeIso = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
export const brDe = (d: Date | string) => (typeof d === "string" ? d : isoDe(d)).split("-").reverse().join("/");
export const diaDaSemana = (d: Date) => d.getUTCDay();
export const somarDias = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);

export function ehIso(t: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
  const d = dataDeIso(t);
  return !Number.isNaN(d.getTime()) && isoDe(d) === t;
}

/** 750 -> "12h30"; 720 -> "12h". */
export function horaCurta(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`;
}

/** 750 -> "12:30" (campos de formulário). */
export function horaRelogio(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** "12:30", "12h30", "12h", "12", "às 15 horas", "3 da tarde" -> minutos (ou null). */
export function lerHorario(texto: string): number | null {
  const t = texto.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
  const m = /(\d{1,2})\s*(?:[:h]\s*(\d{2})?|\s*horas?)?\s*(?:min)?/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (/\b(tarde|noite)\b/.test(t) && h >= 1 && h < 12) h += 12;
  if (/\bmanha\b/.test(t) && h === 12) h = 12;
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Telefone para só dígitos; acrescenta o 55 quando vem com DDD (10 ou 11 dígitos). Devolve null se não parece telefone. */
export function normalizarTelefone(texto: string): string | null {
  let d = texto.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if (d.length < 12 || d.length > 13) return null;
  return d;
}

/** "5598991234567" -> "(98) 99123-4567". */
export function telefoneBonito(d: string): string {
  const n = d.startsWith("55") ? d.slice(2) : d;
  if (n.length === 11) return `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`;
  if (n.length === 10) return `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
  return d;
}

/** "12/12", "12/12/2026", "12-12-26", "12 de dezembro", "dia 12" -> { dia, mes, ano? } (sem inventar o ano). */
export function lerData(texto: string): { dia: number; mes: number; ano: number | null } | null {
  const t = texto.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  let m = /(\d{1,2})\s*[\/.\-]\s*(\d{1,2})(?:\s*[\/.\-]\s*(\d{2,4}))?/.exec(t);
  if (m) {
    const dia = Number(m[1]), mes = Number(m[2]);
    let ano: number | null = m[3] ? Number(m[3]) : null;
    if (ano !== null && ano < 100) ano += 2000;
    if (dia >= 1 && dia <= 31 && mes >= 1 && mes <= 12) return { dia, mes, ano };
    return null;
  }
  m = /(\d{1,2})\s*(?:de\s+)?(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s*(?:de\s+)?(\d{4}))?/.exec(t);
  if (m) return { dia: Number(m[1]), mes: MESES.indexOf(m[2]) + 1, ano: m[3] ? Number(m[3]) : null };
  return null;
}

/** Monta a data se existir no calendário (31/02 não existe). */
export function montarData(ano: number, mes: number, dia: number): Date | null {
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia ? d : null;
}
