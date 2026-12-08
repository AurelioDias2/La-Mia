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

/** Comanda do iFood: o nome vem SEM rótulo, sozinho na linha logo acima da linha do telefone ("0800 200 5011 ID: 123…"). */
const nomeAcimaDoTelefone = (texto: string): string | null => {
  const linhas = texto.split("\n").map(limpa);
  const ehLinhaTelefone = (l: string) => /\bID\s*[:;.]\s*\d/i.test(l) || /^[^\p{L}\d]{0,3}\(?\d{2,4}\)?[\s.-]?\d{3,5}[\s.-]?\d{3,4}\b/u.test(l);
  for (let i = 1; i < linhas.length; i++) {
    if (!ehLinhaTelefone(linhas[i])) continue;
    const cand = linhas[i - 1].replace(/^[^\p{L}]+/u, "").trim();
    if (!cand || /[\d!?:;@#$%]/.test(cand) || /pedido|localizador|entrega|previst|data|cliente|itens|pagamento/i.test(cand)) return null;
    if (cand.split(" ").length > 5) return null;
    return soLetras(cand);
  }
  return null;
};
/** Conserta erros típicos do OCR num endereço: letra solta com acento ("À"→"A"), "O" no lugar do número zero, sobra de sujeira no fim. */
const arrumaEndereco = (s: string | null): string | null => {
  if (!s) return null;
  let t = s.split(" ").map((w) => (/^\p{L}[,.;]?$/u.test(w) ? w.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : w)).join(" ");
  t = t.replace(/,\s*[Oo]\b/g, ", 0");
  if (t.includes(",")) t = t.replace(/(?:\s+\p{L})+$/u, "");
  return limpa(t);
};
/** Complemento ("Comp: Ed. Florenca ap 401"): tira a sujeira solta que sobra no fim da linha depois do número do apartamento. */
const complemento = (texto: string): string | null => {
  const c = campo(texto, /\bcomp(?:lemento)?\b/i);
  if (!c) return null;
  const t = limpa(c.replace(/((?:^|\s)\S*\d{2,}\S*)(?:\s+\S)+$/u, "$1"));
  return soLetras(t, 3, 0.5);
};

/** Devolve no mesmo formato que a IA devolvia, para passar por `interpretarResposta` (que valida tudo de novo). */
export function extrairDoTexto(textoBruto: string): Record<string, string | null> {
  const texto = textoBruto.replace(/\r/g, "");

  const numero = texto.match(/pedido\s*(?:n[.º°o]*)?\s*[:;.\-]?\s*#?\s*(\d{3,8})/i)?.[1] ?? null;

  let nome = campo(texto, /\b(?:cliente|nome)\b/i);
  if (nome) nome = limpa(nome.replace(/\(?\d[\d\s().\-]{6,}\)?/g, "")); // tira telefone grudado no nome
  nome = soLetras(nome) ?? nomeAcimaDoTelefone(texto);

  let endereco = campo(texto, /\bendere[cç]o\b/i);
  let bairro = campo(texto, /\bbairro\b/i);
  if (endereco && !bairro) {
    // "Rua X, 120, Renascenca, Sao Luis" → bairro = penúltima parte
    const partes = endereco.split(",").map(limpa).filter(Boolean);
    if (partes.length >= 3) { bairro = partes[partes.length - 2]; endereco = partes.slice(0, -2).join(", "); }
  }
  endereco = soLetras(arrumaEndereco(endereco), 4, 0.55); // endereço tem número e pontuação
  const comp = endereco ? complemento(texto) : null;
  if (endereco && comp) endereco = `${endereco} – ${comp}`;
  bairro = soLetras(bairro);

  const quando = texto.match(/(?:aberto\s+em|data|realizado\s+em|pedido\s+em)\s*[:;.\-]?\s*(\d{2}\/\d{2}\/\d{2,4}(?:\s+(?:[àa]s\s+)?\d{1,2}[:h]\d{2})?)/i)?.[1] ?? null;

  const canal = /menudino|app\s*site/i.test(texto) ? (texto.match(/menudino[^\n]*|app\s*site[^\n]*/i)?.[0] ?? "MENUDINO APPSITE").trim() : /ifood/i.test(texto) ? "iFood" : null;

  const achados = [numero, nome, endereco, bairro, quando].filter(Boolean).length;
  return {
    orderNumber: numero, customerName: nome, address: endereco, neighborhood: bairro,
    ifoodFee: null, dateTime: quando, channel: canal, photoQuality: achados >= 2 ? "boa" : "ruim",
  };
}
