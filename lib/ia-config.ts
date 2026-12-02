/**
 * Leitura de foto por IA: DESLIGADA por padrão (a equipe digita tudo na mão e a foto é a prova).
 * Pra ligar de novo: variável LEITURA_IA_ATIVA=true na Vercel (e ANTHROPIC_API_KEY).
 */
export const iaLigada = () => process.env.LEITURA_IA_ATIVA === "true";
