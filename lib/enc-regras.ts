import type { OrderAuthRule } from "@prisma/client";
import { DIAS_SEMANA, diaDaSemana, horaCurta, isoDe, somarDias } from "@/lib/enc-tempo";

export type HorarioDia = { enabled: boolean; openMin: number; closeMin: number };
export type ConfigRegras = {
  depositPercent: number;
  fruitAddonCents: number;
  minLeadDays: number;
  maxLeadDays: number;
  slotStepMin: number;
  preBookingHours: number;
  /** índice 0 (domingo) a 6 (sábado) */
  horarios: HorarioDia[];
  /** datas bloqueadas pela Administração (YYYY-MM-DD) -> motivo */
  bloqueadas: Record<string, string>;
};

export const HORARIOS_PADRAO: HorarioDia[] = [
  { enabled: false, openMin: 720, closeMin: 1170 }, // domingo: sem encomendas
  ...Array.from({ length: 6 }, () => ({ enabled: true, openMin: 720, closeMin: 1170 })), // seg a sáb, 12h às 19h30
];

export const CONFIG_PADRAO: ConfigRegras = {
  depositPercent: 50,
  fruitAddonCents: 4000,
  minLeadDays: 3,
  maxLeadDays: 180,
  slotStepMin: 30,
  preBookingHours: 48,
  horarios: HORARIOS_PADRAO,
  bloqueadas: {},
};

export type Violacao = { regra: OrderAuthRule; mensagem: string };

/** "segunda-feira a sábado, das 12h às 19h30" — descrito a partir da configuração, não escrito fixo. */
export function descreverJanela(cfg: ConfigRegras): string {
  const ativos = cfg.horarios.map((h, i) => ({ ...h, i })).filter((h) => h.enabled);
  if (ativos.length === 0) return "no momento não há dias de retirada liberados";
  const mesmo = ativos.every((h) => h.openMin === ativos[0].openMin && h.closeMin === ativos[0].closeMin);
  const seq = ativos.every((h, k) => k === 0 || h.i === ativos[k - 1].i + 1);
  const dias = seq && ativos.length > 1 ? `${DIAS_SEMANA[ativos[0].i]} a ${DIAS_SEMANA[ativos[ativos.length - 1].i]}` : ativos.map((h) => DIAS_SEMANA[h.i]).join(", ");
  if (mesmo) return `de ${dias}, das ${horaCurta(ativos[0].openMin)} às ${horaCurta(ativos[0].closeMin)}`;
  return `de ${dias} (horários variam por dia)`;
}

export const MSG_DOMINGO = "Não realizamos encomendas aos domingos. Selecione outra data ou solicite autorização administrativa.";

export function msgHorario(cfg: ConfigRegras): string {
  return `Horário indisponível. As retiradas de encomendas são realizadas ${descreverJanela(cfg)}.`;
}

/** Valida data + horário de retirada. NÃO muda nada sozinha: devolve as regras violadas, e a tela oferece alterar, copiar a mensagem ou pedir autorização. */
export function validarAgendamento(
  cfg: ConfigRegras,
  p: { data: Date; minutos: number | null; hoje: Date; ignorarAntecedencia?: boolean }
): Violacao[] {
  const v: Violacao[] = [];
  const dow = diaDaSemana(p.data);
  const dia = cfg.horarios[dow];
  const iso = isoDe(p.data);

  if (cfg.bloqueadas[iso] !== undefined) {
    v.push({ regra: "DATA_BLOQUEADA", mensagem: `Data bloqueada pela Administração (${cfg.bloqueadas[iso] || "sem motivo informado"}). Selecione outra data ou solicite autorização.` });
  }
  if (dow === 0 || !dia?.enabled) {
    v.push({ regra: "DOMINGO", mensagem: dow === 0 ? MSG_DOMINGO : `Não há retirada de encomendas neste dia da semana (${DIAS_SEMANA[dow]}). Selecione outra data ou solicite autorização administrativa.` });
  } else if (p.minutos !== null && (p.minutos < dia.openMin || p.minutos > dia.closeMin)) {
    v.push({ regra: "HORARIO", mensagem: msgHorario(cfg) });
  }
  if (!p.ignorarAntecedencia) {
    const dias = Math.round((p.data.getTime() - p.hoje.getTime()) / 86400000);
    if (dias < cfg.minLeadDays) {
      v.push({ regra: "ANTECEDENCIA", mensagem: `A antecedência mínima é de ${cfg.minLeadDays} dias. Escolha uma data a partir de ${isoDe(somarDias(p.hoje, cfg.minLeadDays)).split("-").reverse().join("/")} ou solicite autorização.` });
    } else if (dias > cfg.maxLeadDays) {
      v.push({ regra: "ANTECEDENCIA", mensagem: `Só aceitamos encomendas com até ${Math.round(cfg.maxLeadDays / 30)} meses de antecedência. Solicite autorização para essa data.` });
    }
  }
  return v;
}

/** Lista de horários permitidos para seleção manual naquele dia. */
export function horariosPermitidos(cfg: ConfigRegras, data: Date): number[] {
  const dia = cfg.horarios[diaDaSemana(data)];
  if (!dia?.enabled) return [];
  const out: number[] = [];
  for (let m = dia.openMin; m <= dia.closeMin; m += Math.max(5, cfg.slotStepMin)) out.push(m);
  return out;
}

/** Entrada mínima: percentual do total, arredondado para cima ao centavo. */
export const entradaMinima = (totalCents: number, percent: number) => Math.ceil((totalCents * percent) / 100);

/** Regras já autorizadas (aprovadas) para um pedido: some da lista de violações. */
export function semAutorizadas(v: Violacao[], aprovadas: OrderAuthRule[]): Violacao[] {
  return v.filter((x) => !aprovadas.includes(x.regra));
}
