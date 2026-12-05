// Palavra-chave da retirada: 2 palavras de doce/fruta/chocolate/comida ("CARAMELO DOURADO"), única por encomenda.

const NOMES = [
  "CARAMELO", "PISTACHE", "CEREJA", "AVELÃ", "TRUFA", "CACAU", "BAUNILHA", "CANELA", "MORANGO", "FRAMBOESA", "AMORA", "MARACUJÁ", "LIMÃO", "LARANJA", "COCO",
  "AMÊNDOA", "CASTANHA", "NOZES", "MACADÂMIA", "BRIGADEIRO", "BEIJINHO", "NINHO", "NUTELLA", "MEL", "MENTA", "GENGIBRE", "CHANTILLY", "MERENGUE", "PUDIM", "MOUSSE",
  "BROWNIE", "BISCOITO", "COOKIE", "PRALINÊ", "FONDANT", "GANACHE", "DOCE", "CALDA", "CREME", "FRUTA", "UVA", "PÊSSEGO", "ABACAXI", "MANGA", "GOIABA", "AMEIXA",
  "FIGO", "TÂMARA", "CAFÉ", "CAPPUCCINO", "TORRONE", "MARSHMALLOW", "PAÇOCA", "ROCAMBOLE", "BOMBOM", "CHOCOLATE", "AÇÚCAR", "LEITE", "MANTEIGA", "FARINHA",
];
const ADJETIVOS = [
  "DOURADO", "CREMOSO", "DOCE", "CROCANTE", "MACIO", "INTENSO", "SUAVE", "BRILHANTE", "ESPECIAL", "SABOROSO", "FRESCO", "TOSTADO", "GELADO", "QUENTINHO", "RECHEADO",
  "CARAMELIZADO", "BELGA", "CLÁSSICO", "ENCANTADO", "DELICIOSO", "FOFINHO", "CHEIROSO", "VELUDO", "CRUJENTE", "AMANTEIGADO", "PERFUMADO", "AVELUDADO", "ARTESANAL",
];

export const totalDeCombinacoes = NOMES.length * ADJETIVOS.length;

export function sortearPalavraChave(rnd: () => number = Math.random): string {
  const n = NOMES[Math.floor(rnd() * NOMES.length)];
  const a = ADJETIVOS[Math.floor(rnd() * ADJETIVOS.length)];
  return `${n} ${a}`;
}

export const normalizarPalavraChave = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
