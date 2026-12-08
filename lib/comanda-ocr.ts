/**
 * Leitura GRATUITA da comanda: o aparelho (celular/computador) transforma a foto em texto (OCR) e este arquivo
 * separa o texto nos campos. Sem IA paga. É sempre uma SUGESTÃO que a atendente confere: na dúvida o campo fica vazio.
 * A taxa de entrega NÃO é lida aqui (o OCR erra dígito de papel térmico; ela é sempre digitada).
 */
const limpa = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s:;.\-–—]+|[\s|_]+$/g, "").trim();
/** O rótulo tem que abrir a linha (com no máximo 3 sinais de ruído antes); o valor pode vir na mesma linha ou na seguinte. */
const campo = (texto: string, rotulos: RegExp): string | null => {
  const linhas = texto.split("\n");
  const re = new RegExp(`^[^\\p{L}\\d]{0,3}(?:${rotulos.source})\\s*[:;.\\-]?\\s*(.*)$`, "iu");
  for (let i = 0; i < linhas.length; i++) {
    const m = linhas[i].match(re);
    if (!m) continue;
    const mesma = limpa(m[1]);
    if (mesma) return mesma;
    const proxima = limpa(linhas[i + 1] ?? "");
    if (proxima && !/[:;]/.test(proxima) && !/^[^\p{L}]*(?:tel|fone|cel|endere|bairro|cidade|pedido|total|subtotal|data|item|qtd|obs|pagamento|cpf|entrega|compl|ref)/iu.test(proxima)) return proxima; // valor na linha de baixo (não pode ser outro rótulo)
  }
  return null;
};
/** Só aceita texto que parece nome/endereço de verdade: começa com maiúscula e tem letras suficientes (lixo do OCR como "ann" fica de fora). */
const soLetras = (s: string | null, minimo = 3, razao = 0.75) => {
  if (!s) return null;
  const letras = (s.match(/\p{L}/gu) ?? []).length;
  const semEspacos = s.replace(/\s/g, "").length;
  if (letras < minimo || letras / Math.max(semEspacos, 1) < razao) return null;
  if (!/^\p{Lu}/u.test(s)) return null;
  return s;
};

/** Devolve no mesmo formato que a IA devolvia, para passar por `interpretarResposta` (que valida tudo de novo). */
export function extrairDoTexto(textoBruto: string): Record<string, string | null> {
  const texto = textoBruto.replace(/\r/g, "");

  const numero = texto.match(/pedido\s*(?:n[.º°o]*)?\s*[:;.\-]?\s*#?\s*(\d{3,8})/i)?.[1] ?? null;

  let nome = campo(texto, /\b(?:cliente|nome)\b/i);
  if (nome) nome = limpa(nome.replace(/\(?\d[\d\s().\-]{6,}\)?/g, "")); // tira telefone grudado no nome
  nome = soLetras(nome);

  let endereco = campo(texto, /\bendere[cç]o\b/i);
  let bairro = campo(texto, /\bbairro\b/i);
  if (endereco && !bairro) {
    // "Rua X, 120, Renascenca, Sao Luis" → bairro = penúltima parte
    const partes = endereco.split(",").map(limpa).filter(Boolean);
    if (partes.length >= 3) { bairro = partes[partes.length - 2]; endereco = partes.slice(0, -2).join(", "); }
  }
  endereco = soLetras(endereco, 4, 0.55); // endereço tem número e pontuação
  bairro = soLetras(bairro);

  const quando = texto.match(/(?:aberto\s+em|data|realizado\s+em|pedido\s+em)\s*[:;.\-]?\s*(\d{2}\/\d{2}\/\d{2,4}(?:\s+(?:[àa]s\s+)?\d{1,2}[:h]\d{2})?)/i)?.[1] ?? null;

  const canal = /menudino|app\s*site/i.test(texto) ? (texto.match(/menudino[^\n]*|app\s*site[^\n]*/i)?.[0] ?? "MENUDINO APPSITE").trim() : /ifood/i.test(texto) ? "iFood" : null;

  const achados = [numero, nome, endereco, bairro, quando].filter(Boolean).length;
  return {
    orderNumber: numero, customerName: nome, address: endereco, neighborhood: bairro,
    ifoodFee: null, dateTime: quando, channel: canal, photoQuality: achados >= 2 ? "boa" : "ruim",
  };
}
