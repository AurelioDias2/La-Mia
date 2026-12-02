// Regras de valor do Delivery que a tela e o servidor precisam conhecer (sem depender de banco).

/** Ajuda de combustível: valor fixo por dia trabalhado, igual para todos os motoboys (por enquanto). */
export const AJUDA_COMBUSTIVEL_CENTS = 2000;

/** Teve ajuda de combustível no dia? Quem trabalhou (lançou entrega/ocorrência) ou fez entregas do site próprio. */
export const ajudaDoDia = (trabalhou: boolean, siteCount = 0) => (trabalhou || siteCount > 0 ? AJUDA_COMBUSTIVEL_CENTS : 0);
