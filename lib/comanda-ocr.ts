/**
 * Leitura GRATUITA da comanda: o aparelho (celular/computador) transforma a foto em texto (OCR) e este arquivo
 * separa o texto nos campos. Sem IA paga. É sempre uma SUGESTÃO que a atendente confere: na dúvida o campo fica vazio.
 * A taxa de entrega NÃO é lida aqui (o OCR erra dígito de papel térmico; ela é sempre digitada).
 */
const limpa = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s:;.\-–—]+|[\s|_]+$/g, "").trim();
const campo = (texto: string, rotulos: RegExp): string | null => {
  const m = texto.match(new RegExp(`^.*?(?:${rotulos.source})\\s*[:;.\\-]?\\s*(.+)$`, "im"));
  return m ? limpa(m[1]) : null;
};
const soLetras = (s: string | null) => (s && (s.match(/\p{L}/gu) ?? []).length >= 2 ? s : null);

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
  endereco = soLetras(endereco);
  bairro = soLetras(bairro);

  const quando = texto.match(/(?:aberto\s+em|data|realizado\s+em|pedido\s+em)\s*[:;.\-]?\s*(\d{2}\/\d{2}\/\d{2,4}(?:\s+(?:[àa]s\s+)?\d{1,2}[:h]\d{2})?)/i)?.[1] ?? null;

  const canal = /menudino|app\s*site/i.test(texto) ? (texto.match(/menudino[^\n]*|app\s*site[^\n]*/i)?.[0] ?? "MENUDINO APPSITE").trim() : /ifood/i.test(texto) ? "iFood" : null;

  const achados = [numero, nome, endereco, bairro, quando].filter(Boolean).length;
  return {
    orderNumber: numero, customerName: nome, address: endereco, neighborhood: bairro,
    ifoodFee: null, dateTime: quando, channel: canal, photoQuality: achados >= 2 ? "boa" : "ruim",
  };
}
