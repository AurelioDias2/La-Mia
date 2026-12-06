// Comanda térmica (80 mm, 48 colunas): o MESMO conteúdo vira ESC/POS (impressora) e HTML (pré-visualização / impressão pelo navegador).
// Módulo puro (sem banco e sem crypto) para rodar tanto no servidor quanto no navegador.
import type { ItemMsg } from "@/lib/enc-mensagens";
import { brDe, horaRelogio } from "@/lib/enc-tempo";

export const COLUNAS = 48;

/** g: 0 normal · 1 dupla altura · 2 dupla largura e altura (metade das colunas) */
export type Linha =
  | { t: "texto"; s: string; a?: "c" | "d"; b?: boolean; g?: 0 | 1 | 2 }
  | { t: "par"; e: string; d: string; b?: boolean; g?: 0 | 1 | 2 }
  | { t: "hr" }
  | { t: "branco" };

export type ComandaDados = {
  number: number;
  customerName: string | null;
  phone: string | null;
  pickupDate: string | null; // AAAA-MM-DD
  pickupMin: number | null;
  modality: "RETIRADA" | "ENTREGA";
  items: ItemMsg[];
  notes: string | null;
  packaging: string | null;
  keyword: string | null;
  specialType: "PATROCINIO" | "PARCERIA" | "PAGO_DIRETO_DONA" | null;
  totalCents: number;
  pagoCents: number;
  saldoCents: number;
  statusRotulo: string;
  formasPagamento: string[];
};

export const ROTULO_STATUS: Record<string, string> = {
  RASCUNHO: "Rascunho", AGUARDANDO_PAGAMENTO: "Aguardando pagamento", AGUARDANDO_AUTORIZACAO: "Aguardando autorização", CONFIRMADA: "Confirmada", CANCELADA: "Cancelada",
};
export const ROTULO_FORMA: Record<string, string> = { PIX: "Pix", CARTAO: "Cartão", DINHEIRO: "Dinheiro", PATROCINIO: "Patrocínio", PARCERIA: "Parceria", DIRETO_DONA: "Pago direto à dona", NAO_INFORMADO: "Forma não informada" };
const ROTULO_TIPO: Record<string, string> = { PATROCINIO: "Patrocínio", PARCERIA: "Parceria da loja", PAGO_DIRETO_DONA: "Pago direto à dona" };
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const brl = (c: number) => `R$ ${(c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.replace(/\s/g, " ");
const largura = (g?: number) => (g === 2 ? COLUNAS / 2 : COLUNAS);

/** quebra por palavras; `recuo` é aplicado nas linhas seguintes à primeira */
export function quebrar(texto: string, max: number, recuo = ""): string[] {
  const out: string[] = [];
  let atual = "";
  for (const palavra of texto.replace(/\s+/g, " ").trim().split(" ")) {
    if (!palavra) continue;
    let p = palavra;
    while (p.length > max) { // palavra maior que a linha
      if (atual) { out.push(atual); atual = recuo; }
      out.push((atual || "") + p.slice(0, max - atual.length)); p = p.slice(max - atual.length); atual = recuo;
    }
    if (!atual) atual = p;
    else if ((atual + " " + p).length <= max) atual += " " + p;
    else { out.push(atual); atual = recuo + p; }
  }
  if (atual.trim()) out.push(atual);
  return out;
}

function nomeCookao(i: ItemMsg) {
  return `Cookão ${i.category === "ESPECIAL" ? "especial" : "tradicional"}${i.sizeCm ? ` ${i.sizeCm} cm` : ""}`;
}

export function comandaLinhas(d: ComandaDados): Linha[] {
  const L: Linha[] = [];
  const txt = (s: string, o: { a?: "c" | "d"; b?: boolean; g?: 0 | 1 | 2; recuo?: string } = {}) => { for (const p of quebrar(s, largura(o.g), o.recuo ?? "")) L.push({ t: "texto", s: p, a: o.a, b: o.b, g: o.g }); };
  const par = (e: string, dir: string, o: { b?: boolean; g?: 0 | 1 | 2 } = {}) => L.push({ t: "par", e, d: dir, b: o.b, g: o.g });
  const campo = (rotulo: string, valor: string | null | undefined, o: { b?: boolean; g?: 0 | 1 | 2 } = {}) => { if (valor && valor.trim()) txt(`${rotulo}: ${valor.trim()}`, { ...o, recuo: "  " }); };

  txt("LA MIA DOLCE VITA", { a: "c", b: true, g: 2 });
  txt("Pedido de Encomenda", { a: "c" });
  L.push({ t: "branco" });
  txt(`Nº ${d.number}`, { a: "c", b: true, g: 2 });
  L.push({ t: "hr" });

  campo("Cliente", d.customerName, { b: true });
  campo("Telefone", d.phone);
  if (d.pickupDate) {
    const dt = new Date(`${d.pickupDate}T00:00:00.000Z`);
    txt(`${d.modality === "ENTREGA" ? "ENTREGA" : "RETIRADA"}: ${brDe(d.pickupDate)} (${DIAS[dt.getUTCDay()]})`, { b: true, g: 1 });
  }
  if (d.pickupMin !== null) txt(`HORÁRIO: ${horaRelogio(d.pickupMin)}`, { b: true, g: 1 });
  if (d.specialType) campo("Tipo", ROTULO_TIPO[d.specialType], { b: true });
  L.push({ t: "hr" });

  txt("PRODUTOS", { b: true });
  const cookoes = d.items.filter((i) => i.kind === "COOKAO");
  for (const i of cookoes) {
    par(`${i.quantity}x ${nomeCookao(i)}`, brl(i.totalCents), { b: true });
    if (i.massa) txt(`Massa: ${i.massa}`, { recuo: "   " });
    if (i.recheio) txt(`Recheio: ${i.recheio}`, { recuo: "   " });
    txt(`Frutas: ${i.fruits ? "Sim" : "Não"}`, { recuo: "   " });
  }
  for (const [k, nome] of [["MINI", "Mini cookies 10 g"], ["COOKIE65", "Cookies 65 g"]] as const) {
    const g = d.items.filter((i) => i.kind === k);
    if (g.length === 0) continue;
    par(`${g.reduce((a, i) => a + i.quantity, 0)}x ${nome}`, brl(g.reduce((a, i) => a + i.totalCents, 0)), { b: true });
    for (const i of g) par(`   ${i.quantity} ${i.flavor ?? ""}`.trimEnd(), brl(i.totalCents));
  }
  for (const i of d.items.filter((x) => x.kind === "PERSONALIZADO")) {
    par(`${i.quantity}x ${i.label}`, brl(i.totalCents), { b: true });
  }
  if (d.items.length === 0) txt("(sem produtos)");
  campo("Embalagem", d.packaging);
  campo("Obs", d.notes);
  L.push({ t: "hr" });

  par("Total:", brl(d.totalCents));
  par("Pago:", brl(d.pagoCents));
  par("FALTA COBRAR:", brl(d.saldoCents), { b: true, g: 1 });
  campo("Status", d.statusRotulo);
  if (d.formasPagamento.length) campo("Pagamento", d.formasPagamento.join(", "));

  if (d.keyword && d.keyword.trim()) {
    L.push({ t: "hr" });
    txt("PALAVRA-CHAVE", { a: "c" });
    txt(d.keyword.trim(), { a: "c", b: true, g: 2 });
  }
  L.push({ t: "hr" });
  txt("Obrigado pela preferência!", { a: "c", b: true });
  return L;
}

const doisDig = (n: number) => String(n).padStart(2, "0");
export function rotuloDataHora(quando: Date): string {
  const p = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(quando);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("day")}/${g("month")}/${g("year")} ${doisDig(Number(g("hour")) % 24)}:${g("minute")}`;
}
/** a data/hora da impressão fica fora do "conteúdo" (não conta como alteração da encomenda) */
export const comRodape = (linhas: Linha[], quando: Date): Linha[] => [...linhas, { t: "texto", s: `Impresso em ${rotuloDataHora(quando)}`, a: "c" }];

export function comandaTeste(p: { impressora: string | null; quando: Date; larguraMm: number }): Linha[] {
  return comRodape([
    { t: "texto", s: "TESTE DE IMPRESSAO", a: "c", b: true, g: 2 },
    { t: "texto", s: "La Mia Dolce Vita", a: "c" },
    { t: "hr" },
    { t: "texto", s: `Impressora: ${p.impressora || "(padrao)"}` },
    { t: "texto", s: `Papel: ${p.larguraMm} mm` },
    { t: "texto", s: "Acentos: áàâãéêíóôõúç ÁÀÂÃÉÊÍÓÔÕÚÇ", b: false },
    { t: "texto", s: "Negrito: 0123456789", b: true },
    { t: "par", e: "Total:", d: "R$ 123,45" },
    { t: "hr" },
    { t: "texto", s: "Se tudo saiu certo, a impressora esta pronta.", a: "c" },
  ], p.quando);
}

// ---------------------------------------------------------------- ESC/POS

export type Charset = "cp860" | "cp850" | "ascii";
// bytes 0x80..0xFF de cada página de código (gerado a partir das tabelas oficiais CP860 e CP850)
const TAB_CP860 = "ÇüéâãàÁçêÊèÍÔìÃÂÉÀÈôõòÚùÌÕÜ¢£Ù₧ÓáíóúñÑªº¿Ò¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";
const TAB_CP850 = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ";
const SUBST: Record<string, string> = { "—": "-", "–": "-", "·": "-", "’": "'", "‘": "'", "“": '"', "”": '"', "…": "...", "×": "x", " ": " ", "•": "-" };

export function codificar(texto: string, charset: Charset): number[] {
  const tab = charset === "cp860" ? TAB_CP860 : charset === "cp850" ? TAB_CP850 : "";
  const out: number[] = [];
  for (const ch0 of texto) {
    const ch = SUBST[ch0] ?? ch0;
    for (const c of ch) {
      const code = c.codePointAt(0)!;
      if (code >= 32 && code < 127) { out.push(code); continue; }
      const i = tab ? tab.indexOf(c) : -1;
      if (i >= 0) { out.push(0x80 + i); continue; }
      const base = c.normalize("NFD").replace(/[̀-ͯ]/g, ""); // sem acento
      const b = base.codePointAt(0)!;
      out.push(base.length === 1 && b >= 32 && b < 127 ? b : 63); // "?" para o que não existe na impressora
    }
  }
  return out;
}

const ESC = 0x1b, GS = 0x1d, LF = 0x0a;
export type OpcoesEscPos = { corte: boolean; charset?: Charset };

export function paraEscPos(linhas: Linha[], op: OpcoesEscPos): Uint8Array {
  const cs: Charset = op.charset ?? "cp860";
  const b: number[] = [ESC, 0x40, ESC, 0x74, cs === "cp860" ? 3 : cs === "cp850" ? 2 : 0]; // inicializa e escolhe a página de código
  for (const l of linhas) {
    if (l.t === "branco") { b.push(LF); continue; }
    if (l.t === "hr") { b.push(ESC, 0x61, 0, ...Array(COLUNAS).fill(0x2d), LF); continue; }
    const g = l.g ?? 0;
    b.push(ESC, 0x61, l.t === "texto" && l.a === "c" ? 1 : l.t === "texto" && l.a === "d" ? 2 : 0, ESC, 0x45, l.b ? 1 : 0, GS, 0x21, g === 2 ? 0x11 : g === 1 ? 0x01 : 0);
    if (l.t === "texto") b.push(...codificar(l.s, cs));
    else {
      const cols = largura(g);
      const e = codificar(l.e, cs), dd = codificar(l.d, cs);
      const meio = Math.max(1, cols - e.length - dd.length);
      b.push(...e, ...Array(meio).fill(0x20), ...dd);
    }
    b.push(LF, GS, 0x21, 0, ESC, 0x45, 0);
  }
  b.push(ESC, 0x61, 0, ESC, 0x64, 5); // avança o papel
  if (op.corte) b.push(GS, 0x56, 0x00); // corte total: cada comanda cai separada
  return Uint8Array.from(b);
}

export function paraBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ---------------------------------------------------------------- HTML (pré-visualização e plano B pelo navegador)

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function linhaTexto(l: Linha): string {
  if (l.t === "branco") return "";
  if (l.t === "hr") return "-".repeat(COLUNAS);
  const cols = largura(l.g);
  if (l.t === "par") return l.e + " ".repeat(Math.max(1, cols - l.e.length - l.d.length)) + l.d;
  if (l.a === "c") return " ".repeat(Math.max(0, Math.floor((cols - l.s.length) / 2))) + l.s;
  if (l.a === "d") return " ".repeat(Math.max(0, cols - l.s.length)) + l.s;
  return l.s;
}

export function paraHtml(linhas: Linha[]): string {
  return linhas.map((l) => {
    const g = l.t === "hr" || l.t === "branco" ? 0 : l.g ?? 0;
    const estilo = `${l.t !== "hr" && l.t !== "branco" && l.b ? "font-weight:700;" : ""}${g === 2 ? "font-size:2em;line-height:1.1;" : g === 1 ? "transform:scaleY(1.7);transform-origin:top;margin-bottom:.75em;" : ""}`;
    return `<div style="${estilo}">${esc(linhaTexto(l)) || "&nbsp;"}</div>`;
  }).join("");
}

/** documento completo para o plano B (impressão pelo navegador, uma página por comanda) */
export function documentoHtml(comandas: Linha[][]): string {
  const paginas = comandas.map((c, i) => `<section style="${i < comandas.length - 1 ? "page-break-after:always;" : ""}">${paraHtml(c)}</section>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Comandas</title><style>@page{size:80mm auto;margin:0}html,body{margin:0;padding:0}body{width:72mm;padding:2mm 4mm;font-family:"Courier New",monospace;font-size:9.3px;line-height:1.25;color:#000}section{white-space:pre;overflow:hidden}</style></head><body>${paginas}</body></html>`;
}
