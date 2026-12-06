import type { OrderModality, OrderProductKind } from "@prisma/client";
import { parseBRL } from "@/lib/money";
import { acharPorNome, semAcento } from "@/lib/enc-match";
import type { Catalogo, EntradaItem } from "@/lib/enc-preco";
import { isoDe, lerData, lerHorario, montarData, normalizarTelefone } from "@/lib/enc-tempo";

// Leitura do formulário colado do WhatsApp. Primeiro um leitor por regras (entende o nosso formulário padrão, funciona sem IA);
// a IA, quando disponível, entende variações e ordem diferente. Nada é inventado: o que não foi encontrado fica em "faltando".

export type Leitura = {
  fonte: "REGRAS" | "IA";
  nome: string | null;
  telefone: string | null;
  data: { dia: number; mes: number; ano: number | null } | null;
  minutos: number | null;
  produto: Exclude<OrderProductKind, "PERSONALIZADO"> | null;
  tamanhoCm: number | null;
  massa: string | null;
  recheio: string | null;
  frutas: boolean | null; // null = não informado (vale Não)
  quantidadeTotal: number | null;
  sabores: { texto: string; quantidade: number }[];
  observacoes: string | null;
  valorInformadoCents: number | null;
  modalidade: OrderModality | null;
};

export const leituraVazia = (fonte: Leitura["fonte"]): Leitura => ({
  fonte, nome: null, telefone: null, data: null, minutos: null, produto: null, tamanhoCm: null, massa: null, recheio: null, frutas: null,
  quantidadeTotal: null, sabores: [], observacoes: null, valorInformadoCents: null, modalidade: null,
});

const ROTULOS: [string, RegExp][] = [
  ["nome", /^(?:nome(?:\s+completo)?|cliente)$/],
  ["telefone", /^(?:telefone|tel|whats(?:app)?|celular|contato|telefone\s*\/\s*whatsapp|whatsapp\s*\/\s*telefone|fone)$/],
  ["data", /^(?:data(?:\s+d[aeo]s?\s+(?:retirada|encomenda|entrega))?|dia)$/],
  ["hora", /^(?:hor[aá]rio(?:\s+d[aeo]s?\s+(?:retirada|entrega))?|hora)$/],
  ["produto", /^produtos?$/],
  ["tamanho", /^(?:tamanho|tam)$/],
  ["massa", /^(?:sabor\s+da\s+massa|massa)$/],
  ["recheio", /^(?:sabor\s+do\s+recheio|recheio)$/],
  ["frutas", /^(?:decora[cç][aã]o(?:\s+com\s+frutas)?|frutas|com\s+frutas)$/],
  ["quantidade", /^(?:quantidade(?:\s+total)?|qtd(?:\.|\s+total)?|total\s+de\s+unidades)$/],
  ["sabores", /^(?:sabores?(?:\s+escolhidos?)?(?:\s+e\s+quantidades?(?:\s+de\s+cada\s+sabor)?)?|sabores?\s+escolhidos?\s+e\s+quantidade\s+de\s+cada\s+sabor)$/],
  ["obs", /^(?:observa[cç][oõ]es|observa[cç][aã]o|obs\.?)$/],
  ["valor", /^(?:valor(?:\s+total)?|pre[cç]o|total)$/],
  ["modalidade", /^(?:modalidade|retirada\s+ou\s+entrega)$/],
];

function rotuloDe(chave: string): string | null {
  const k = semAcento(chave).replace(/[*_]/g, "").replace(/\s+/g, " ").trim();
  for (const [nome, re] of ROTULOS) if (re.test(k)) return nome;
  return null;
}

/** "Fulana: 20 cm" -> campos por rótulo; linhas sem rótulo grudam no último campo (sabores em várias linhas, observações longas). */
function separarCampos(texto: string): { campos: Record<string, string>; soltas: string[] } {
  const campos: Record<string, string> = {};
  const soltas: string[] = [];
  let atual: string | null = null;
  for (const bruta of texto.replace(/\r/g, "").split("\n")) {
    const linha = bruta.replace(/^[\s•▪️\-–*]+/, "").trim();
    if (!linha) continue;
    const m = /^([^:：]{2,60})[:：]\s*(.*)$/.exec(linha);
    const nome = m ? rotuloDe(m[1]) : null;
    if (m && nome) {
      atual = nome;
      campos[nome] = campos[nome] ? `${campos[nome]}\n${m[2]}` : m[2];
    } else if (atual) {
      campos[atual] = `${campos[atual]}\n${linha}`.trim();
    } else {
      soltas.push(linha);
    }
  }
  return { campos, soltas };
}

function lerQuantidadesPorSabor(trecho: string): { texto: string; quantidade: number }[] {
  const out: { texto: string; quantidade: number }[] = [];
  const partes = trecho.split(/[\n;]|,(?!\d)|\se\s(?=\d)/).map((s) => s.trim()).filter(Boolean);
  for (const p of partes) {
    const limpo = p.replace(/^[\s•\-–*]+/, "");
    let m = /^(\d{1,4})\s*(?:x|un\.?|und\.?|unidades?|de)?\s*[-–:]?\s*(.+)$/i.exec(limpo);
    if (m && /[a-zA-ZÀ-ú]/.test(m[2])) { out.push({ texto: m[2].replace(/[.;]$/, "").trim(), quantidade: Number(m[1]) }); continue; }
    m = /^(.+?)\s*(?:[:\-–]|x)\s*(\d{1,4})\s*(?:un\.?|und\.?|unidades?)?$/i.exec(limpo);
    if (m) out.push({ texto: m[1].trim(), quantidade: Number(m[2]) });
  }
  return out;
}

export function lerFormularioPorRegras(texto: string): Leitura {
  const r = leituraVazia("REGRAS");
  const { campos, soltas } = separarCampos(texto);
  const geral = `${texto}`;

  if (campos.nome) r.nome = campos.nome.split("\n")[0].trim() || null;
  const tel = campos.telefone ?? /(\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4})/.exec(geral)?.[1] ?? null;
  if (tel) r.telefone = normalizarTelefone(tel);

  // data e hora (podem vir no mesmo campo: "12/12, 15h")
  const dataTxt = campos.data ?? "";
  const dt = lerData(dataTxt);
  if (dt) r.data = dt;
  const horaTxt = campos.hora ?? (dt ? dataTxt.replace(/(\d{1,2})\s*[\/.\-]\s*(\d{1,2})(?:\s*[\/.\-]\s*(\d{2,4}))?/, " ").replace(/\b(?:de\s+)?\w+feira\b/gi, " ") : "");
  if (horaTxt.trim()) r.minutos = lerHorario(horaTxt);

  const prod = semAcento(`${campos.produto ?? ""}`);
  const todo = semAcento(geral);
  if (/mini/.test(prod) || (!prod && /mini\s*cookies?/.test(todo))) r.produto = "MINI";
  else if (/65/.test(prod) || /cookies?\s+(?:de\s+)?65/.test(todo)) r.produto = "COOKIE65";
  else if (/cook(?:ao|oes)/.test(prod) || (!prod && /cook(?:ao|oes)/.test(todo))) r.produto = "COOKAO";
  else if (!prod && campos.massa) r.produto = "COOKAO";

  const tam = /(\d{2})\s*cm/i.exec(`${campos.tamanho ?? ""} ${campos.produto ?? ""}`) ?? /(\d{2})\s*cm/i.exec(geral);
  if (tam) r.tamanhoCm = Number(tam[1]);
  if (campos.massa) r.massa = campos.massa.split("\n")[0].trim() || null;
  if (campos.recheio) r.recheio = campos.recheio.split("\n")[0].trim() || null;
  if (campos.frutas !== undefined) {
    const f = semAcento(campos.frutas).trim();
    r.frutas = /^(sim|s\b|com)/.test(f) ? true : /^(nao|n\b|sem)/.test(f) ? false : null;
  }
  if (campos.quantidade) { const q = /(\d{1,4})/.exec(campos.quantidade); if (q) r.quantidadeTotal = Number(q[1]); }
  if (campos.sabores) r.sabores = lerQuantidadesPorSabor(campos.sabores);
  if (campos.obs?.trim()) r.observacoes = campos.obs.trim();
  if (campos.valor) { const v = /R?\$?\s*([\d.,]+)/i.exec(campos.valor); if (v) r.valorInformadoCents = parseBRL(v[1]); }
  if (campos.modalidade) r.modalidade = /entrega/.test(semAcento(campos.modalidade)) ? "ENTREGA" : "RETIRADA";
  if (!campos.modalidade && /\bentrega\b/.test(semAcento(campos.obs ?? ""))) r.modalidade = null; // só autorização muda isso: nunca presumir
  void soltas;
  return r;
}

// ---------------------------------------------------------------- IA (opcional)

export const SCHEMA_LEITURA = {
  type: "object",
  additionalProperties: false,
  required: ["nome", "telefone", "dia", "mes", "ano", "horario", "produto", "tamanhoCm", "massa", "recheio", "frutas", "quantidadeTotal", "sabores", "observacoes", "valorInformado", "modalidade"],
  properties: {
    nome: { anyOf: [{ type: "string" }, { type: "null" }] },
    telefone: { anyOf: [{ type: "string" }, { type: "null" }] },
    dia: { anyOf: [{ type: "integer" }, { type: "null" }] },
    mes: { anyOf: [{ type: "integer" }, { type: "null" }] },
    ano: { anyOf: [{ type: "integer" }, { type: "null" }] },
    horario: { anyOf: [{ type: "string" }, { type: "null" }] },
    produto: { anyOf: [{ type: "string", enum: ["COOKAO", "MINI", "COOKIE65"] }, { type: "null" }] },
    tamanhoCm: { anyOf: [{ type: "integer" }, { type: "null" }] },
    massa: { anyOf: [{ type: "string" }, { type: "null" }] },
    recheio: { anyOf: [{ type: "string" }, { type: "null" }] },
    frutas: { anyOf: [{ type: "boolean" }, { type: "null" }] },
    quantidadeTotal: { anyOf: [{ type: "integer" }, { type: "null" }] },
    sabores: { type: "array", items: { type: "object", additionalProperties: false, required: ["texto", "quantidade"], properties: { texto: { type: "string" }, quantidade: { type: "integer" } } } },
    observacoes: { anyOf: [{ type: "string" }, { type: "null" }] },
    valorInformado: { anyOf: [{ type: "string" }, { type: "null" }] },
    modalidade: { anyOf: [{ type: "string", enum: ["RETIRADA", "ENTREGA"] }, { type: "null" }] },
  },
} as const;

export const PROMPT_LEITURA = `Você lê mensagens de WhatsApp de clientes de uma confeitaria (La Mia Dolce Vita) que fazem encomendas de cookies.
Extraia SOMENTE o que está escrito na mensagem. Se uma informação não aparece, devolva null (ou lista vazia). NUNCA invente nem deduza dados.
Produtos: COOKAO (cookão de 20 ou 25 cm, com massa e recheio), MINI (mini cookies de 10 g), COOKIE65 (cookies de 65 g).
Para MINI e COOKIE65 liste cada sabor com a quantidade. Telefone: copie como está escrito. Horário: copie como está escrito (ex.: "15h"). Data: dia, mês e ano só se estiverem escritos.
frutas = true só se o cliente pediu decoração com frutas; false se disse não; null se não falou.
valorInformado: só se o cliente escreveu um valor em reais. modalidade: ENTREGA só se o cliente pediu entrega.
Observações: tudo o que o cliente escreveu como pedido extra, sem repetir os campos acima.`;

export type ExecutorTexto = (p: { schema: object; prompt: string; texto: string }) => Promise<unknown>;

export function leituraDaIA(raw: any): Leitura {
  const r = leituraVazia("IA");
  const s = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
  r.nome = s(raw?.nome);
  r.telefone = s(raw?.telefone) ? normalizarTelefone(String(raw.telefone)) : null;
  if (Number.isInteger(raw?.dia) && Number.isInteger(raw?.mes)) r.data = { dia: raw.dia, mes: raw.mes, ano: Number.isInteger(raw?.ano) ? raw.ano : null };
  r.minutos = s(raw?.horario) ? lerHorario(raw.horario) : null;
  r.produto = ["COOKAO", "MINI", "COOKIE65"].includes(raw?.produto) ? raw.produto : null;
  r.tamanhoCm = Number.isInteger(raw?.tamanhoCm) ? raw.tamanhoCm : null;
  r.massa = s(raw?.massa);
  r.recheio = s(raw?.recheio);
  r.frutas = typeof raw?.frutas === "boolean" ? raw.frutas : null;
  r.quantidadeTotal = Number.isInteger(raw?.quantidadeTotal) ? raw.quantidadeTotal : null;
  r.sabores = Array.isArray(raw?.sabores) ? raw.sabores.filter((x: any) => typeof x?.texto === "string" && Number.isInteger(x?.quantidade) && x.quantidade > 0).map((x: any) => ({ texto: x.texto.trim(), quantidade: x.quantidade })) : [];
  r.observacoes = s(raw?.observacoes);
  r.valorInformadoCents = s(raw?.valorInformado) ? parseBRL(String(raw.valorInformado).replace(/[^\d.,]/g, "")) : null;
  r.modalidade = raw?.modalidade === "ENTREGA" || raw?.modalidade === "RETIRADA" ? raw.modalidade : null;
  return r;
}

/** IA primeiro (entende variações); o leitor por regras completa o que a IA deixou em branco. Se a IA falhar, vale o leitor por regras. */
export async function lerFormulario(texto: string, executor: ExecutorTexto | null): Promise<{ leitura: Leitura; iaStatus: "OK" | "INDISPONIVEL" | "DESLIGADA"; iaBruto: unknown | null; erroIA?: string }> {
  const porRegras = lerFormularioPorRegras(texto);
  if (!executor) return { leitura: porRegras, iaStatus: "DESLIGADA", iaBruto: null };
  try {
    const bruto = await executor({ schema: SCHEMA_LEITURA, prompt: PROMPT_LEITURA, texto });
    const ia = leituraDaIA(bruto);
    const m: Leitura = { ...ia };
    for (const k of Object.keys(m) as (keyof Leitura)[]) {
      const v = m[k] as unknown;
      const vazio = v === null || (Array.isArray(v) && v.length === 0);
      if (vazio && k !== "fonte") (m as any)[k] = porRegras[k];
    }
    return { leitura: m, iaStatus: "OK", iaBruto: bruto };
  } catch (e) {
    return { leitura: porRegras, iaStatus: "INDISPONIVEL", iaBruto: null, erroIA: e instanceof Error ? e.message : "falha" };
  }
}

// ---------------------------------------------------------------- da leitura para itens do cardápio

export type Rascunho = {
  nome: string | null;
  telefone: string | null;
  dataIso: string | null;
  anoAssumido: boolean;
  minutos: number | null;
  modalidade: OrderModality;
  itens: EntradaItem[];
  observacoes: string | null;
  valorInformadoCents: number | null;
  /** o que falta e precisa ser preenchido (campo a campo) */
  faltando: string[];
  /** o que a leitura achou duvidoso e precisa de olho humano */
  avisos: string[];
};

export function montarRascunho(l: Leitura, cat: Catalogo, hoje: Date): Rascunho {
  const faltando: string[] = [];
  const avisos: string[] = [];
  if (!l.nome) faltando.push("Nome completo");
  if (!l.telefone) faltando.push("Telefone/WhatsApp");

  let dataIso: string | null = null;
  let anoAssumido = false;
  if (!l.data) faltando.push("Data da retirada");
  else {
    let ano = l.data.ano;
    if (ano === null) {
      anoAssumido = true;
      ano = hoje.getUTCFullYear();
      const tentativa = montarData(ano, l.data.mes, l.data.dia);
      if (tentativa && tentativa.getTime() < hoje.getTime()) ano += 1;
    }
    const d = montarData(ano, l.data.mes, l.data.dia);
    if (!d) { faltando.push("Data da retirada (data inválida)"); }
    else {
      dataIso = isoDe(d);
      if (anoAssumido) avisos.push(`O cliente não informou o ano: assumi ${ano}. Confirme a data (${dataIso.split("-").reverse().join("/")}).`);
    }
  }
  if (l.minutos === null) faltando.push("Horário da retirada");

  const itens: EntradaItem[] = [];
  if (!l.produto) faltando.push("Produto (Cookão, Mini Cookies de 10 g ou Cookies de 65 g)");
  else if (l.produto === "COOKAO") {
    const tam = l.tamanhoCm;
    if (!tam) faltando.push("Tamanho do cookão (20 cm ou 25 cm)");
    else if (![20, 25].includes(tam)) { faltando.push("Tamanho do cookão (só temos 20 cm e 25 cm)"); }
    const massas = cat.componentes.filter((c) => c.role === "MASSA");
    const recheios = cat.componentes.filter((c) => c.role === "RECHEIO");
    let massaId: string | null = null, recheioId: string | null = null;
    if (!l.massa) faltando.push("Sabor da massa");
    else {
      const a = acharPorNome(l.massa, massas, (c) => c.name);
      if (!a.item) faltando.push(`Sabor da massa (“${l.massa}” não existe no cardápio)`);
      else { massaId = a.item.id; if (a.candidatos.length > 1) avisos.push(`Massa “${l.massa}” pode ser mais de uma opção: conferi como ${a.item.name}.`); }
    }
    if (!l.recheio) faltando.push("Sabor do recheio");
    else {
      const a = acharPorNome(l.recheio, recheios, (c) => c.name);
      if (!a.item) faltando.push(`Sabor do recheio (“${l.recheio}” não existe no cardápio)`);
      else { recheioId = a.item.id; if (a.candidatos.length > 1) avisos.push(`Recheio “${l.recheio}” pode ser mais de uma opção: conferi como ${a.item.name}.`); }
    }
    if (l.frutas === null) avisos.push("Decoração com frutas não informada: considerei NÃO.");
    // mesmo incompleto, o item vai para a tela com o que foi lido: a pessoa só corrige o campo que faltou (a venda não fecha sem ele)
    if (tam && [20, 25].includes(tam)) itens.push({ kind: "COOKAO", sizeCm: tam, massaId, recheioId, fruits: l.frutas === true, quantity: 1 });
  } else {
    const kind = l.produto;
    const sabs = cat.saboresUnit.filter((s) => s.kind === kind);
    if (l.sabores.length === 0) faltando.push("Sabores e a quantidade de cada um");
    const itemSabores: { saborId: string; quantity: number }[] = [];
    for (const s of l.sabores) {
      const a = acharPorNome(s.texto, sabs, (x) => x.name);
      if (!a.item) { faltando.push(`Sabor “${s.texto}” não existe no cardápio`); continue; }
      if (a.candidatos.length > 1) avisos.push(`Sabor “${s.texto}” pode ser: ${a.candidatos.map((c) => c.name).join(" ou ")}. Conferi como ${a.item.name}.`);
      const ja = itemSabores.find((x) => x.saborId === a.item!.id);
      if (ja) ja.quantity += s.quantidade; else itemSabores.push({ saborId: a.item.id, quantity: s.quantidade });
    }
    if (l.quantidadeTotal === null && l.sabores.length > 0) avisos.push("Quantidade total não informada: usei a soma dos sabores.");
    if (itemSabores.length > 0) itens.push({ kind, sabores: itemSabores, quantidadeTotalInformada: l.quantidadeTotal });
  }

  return {
    nome: l.nome, telefone: l.telefone, dataIso, anoAssumido, minutos: l.minutos, modalidade: l.modalidade ?? "RETIRADA", itens,
    observacoes: l.observacoes, valorInformadoCents: l.valorInformadoCents, faltando, avisos,
  };
}
