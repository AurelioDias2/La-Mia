// Um relatório descrito UMA vez (Documento) e entregue em três formatos: mensagem (WhatsApp), PDF e Excel.
// Só roda no servidor.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import ExcelJS from "exceljs";
import { formatBRL } from "@/lib/money";

/** Dinheiro: `{ c: centavos }` vira "R$ 8,50" no texto/PDF e número com formato de moeda no Excel. */
export type Dinheiro = { c: number };
export type Celula = string | number | null | Dinheiro;

export type Secao =
  | { tipo: "linhas"; titulo?: string; linhas: { rotulo: string; valor: Celula; destaque?: boolean }[] }
  | { tipo: "tabela"; titulo?: string; colunas: { titulo: string; peso?: number; dinheiro?: boolean }[]; linhas: Celula[][] }
  | { tipo: "barras"; titulo?: string; barras: { rotulo: string; centavos: number }[] }
  | { tipo: "texto"; titulo?: string; paragrafos: string[] }
  | { tipo: "fotos"; titulo?: string; itens: { legenda: string; evidenceId: string }[] };

/** Fotos já reduzidas (JPEG leve), por id de comprovante. Montadas por lib/exportacao-fotos.ts. */
export type FotosPreparadas = Map<string, { jpeg: Buffer; largura: number; altura: number }>;

export type Documento = { titulo: string; subtitulo?: string; secoes: Secao[]; nomeArquivo: string; /** Nome do módulo no cabeçalho (padrão: Delivery). */ modulo?: string };

/** Célula que começa com = + - @ vira fórmula quando abre no Excel/Planilhas: coloca uma aspa na frente (números continuam números). */
export const neutralizarFormula = (t: string) => (/^[=+@]/.test(t) || /^-(?!\d+([.,]\d+)?$)/.test(t) ? `'${t}` : t);

const ehDinheiro = (v: Celula): v is Dinheiro => typeof v === "object" && v !== null && "c" in v;
export const textoDaCelula = (v: Celula): string => (v === null || v === undefined ? "" : ehDinheiro(v) ? formatBRL(v.c) : String(v));
const limpar = (t: string) => t.replace(/ /g, " ");

// ---------------------------------------------------------------------------
// MENSAGEM (WhatsApp: *negrito*)
// ---------------------------------------------------------------------------
export function paraTexto(doc: Documento, opcoes: { baseUrl?: string } = {}): string {
  const out: string[] = [`*La Mia Dolce Vita — ${doc.modulo ?? "Delivery"}*`, `*${doc.titulo}*`];
  if (doc.subtitulo) out.push(doc.subtitulo);
  for (const s of doc.secoes) {
    out.push("");
    if (s.titulo) out.push(`*${s.titulo}*`);
    if (s.tipo === "linhas") {
      for (const l of s.linhas) out.push(`${l.destaque ? "*" : ""}${l.rotulo}: ${textoDaCelula(l.valor)}${l.destaque ? "*" : ""}`);
    } else if (s.tipo === "tabela") {
      if (s.linhas.length === 0) out.push("(nada no período)");
      for (const linha of s.linhas) out.push(`• ${linha.map(textoDaCelula).filter((x) => x !== "").join(" · ")}`);
    } else if (s.tipo === "barras") {
      const max = Math.max(1, ...s.barras.map((b) => Math.abs(b.centavos)));
      for (const b of s.barras) out.push(`${b.rotulo}: ${"█".repeat(Math.max(1, Math.round((Math.abs(b.centavos) / max) * 10)))} ${formatBRL(b.centavos)}`);
    } else if (s.tipo === "fotos") {
      if (s.itens.length === 0) out.push("(nenhuma)");
      for (const f of s.itens) out.push(`• ${f.legenda}${opcoes.baseUrl ? `\n  Foto: ${opcoes.baseUrl}/api/delivery/evidence/${f.evidenceId}` : ""}`);
      if (opcoes.baseUrl && s.itens.length > 0) out.push("(os links de foto abrem com o seu login no site)");
    } else {
      out.push(...s.paragrafos);
    }
  }
  return limpar(out.join("\n"));
}

// ---------------------------------------------------------------------------
// PDF (A4, Helvetica — cobre os acentos do português)
// ---------------------------------------------------------------------------
const PERMITIDOS = /[^ -~¡-ÿ–—‘’“”•…]/g;
const seguro = (t: string) => limpar(t).replace(PERMITIDOS, "").replace(/\s+/g, " ").trim();

function quebrar(texto: string, fonte: PDFFont, tamanho: number, largura: number): string[] {
  const palavras = seguro(texto).split(" ");
  const linhas: string[] = [];
  let atual = "";
  for (const p of palavras) {
    const tentativa = atual ? `${atual} ${p}` : p;
    if (fonte.widthOfTextAtSize(tentativa, tamanho) <= largura) atual = tentativa;
    else {
      if (atual) linhas.push(atual);
      // palavra maior que a coluna: corta
      let resto = p;
      while (fonte.widthOfTextAtSize(resto, tamanho) > largura && resto.length > 1) {
        let n = resto.length - 1;
        while (n > 1 && fonte.widthOfTextAtSize(resto.slice(0, n), tamanho) > largura) n--;
        linhas.push(resto.slice(0, n));
        resto = resto.slice(n);
      }
      atual = resto;
    }
  }
  if (atual) linhas.push(atual);
  return linhas.length ? linhas : [""];
}

export async function paraPdf(doc: Documento, fotos: FotosPreparadas = new Map()): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595, H = 842, M = 40, util = W - 2 * M;
  const vinho = rgb(0.45, 0.13, 0.18), cinza = rgb(0.4, 0.4, 0.4), claro = rgb(0.93, 0.9, 0.86);
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;

  const garantir = (altura: number) => {
    if (y - altura < M + 24) { page = pdf.addPage([W, H]); y = H - M; }
  };
  const escrever = (t: string, x: number, tam: number, f: PDFFont, cor = rgb(0.1, 0.1, 0.1)) => page.drawText(t, { x, y, size: tam, font: f, color: cor });

  garantir(60);
  escrever(`La Mia Dolce Vita — ${doc.modulo ?? "Delivery"}`, M, 9, normal, cinza); y -= 18;
  for (const l of quebrar(doc.titulo, negrito, 16, util)) { escrever(l, M, 16, negrito, vinho); y -= 20; }
  if (doc.subtitulo) for (const l of quebrar(doc.subtitulo, normal, 10, util)) { garantir(14); escrever(l, M, 10, normal, cinza); y -= 14; }
  y -= 6;

  for (const s of doc.secoes) {
    if (s.titulo) { garantir(30); y -= 6; escrever(seguro(s.titulo), M, 11.5, negrito, vinho); y -= 5; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: claro }); y -= 12; }

    if (s.tipo === "linhas") {
      for (const l of s.linhas) {
        const valor = seguro(textoDaCelula(l.valor));
        const f = l.destaque ? negrito : normal;
        const largRot = util - f.widthOfTextAtSize(valor, 10) - 12;
        const rotulo = quebrar(l.rotulo, f, 10, Math.max(80, largRot));
        garantir(14 * rotulo.length);
        rotulo.forEach((linha, i) => {
          escrever(linha, M, 10, f);
          if (i === 0) escrever(valor, W - M - f.widthOfTextAtSize(valor, 10), 10, f);
          y -= 13;
        });
      }
    } else if (s.tipo === "tabela") {
      const pesos = s.colunas.map((c) => c.peso ?? 1);
      const soma = pesos.reduce((a, b) => a + b, 0);
      const larg = pesos.map((p) => (p / soma) * util);
      const tam = 8.5, lh = 11;
      // cabeçalho
      garantir(20);
      page.drawRectangle({ x: M, y: y - 4, width: util, height: 15, color: claro });
      let x = M + 3;
      s.colunas.forEach((c, i) => { escrever(seguro(c.titulo), x, tam, negrito); x += larg[i]; });
      y -= 16;
      if (s.linhas.length === 0) { escrever("(nada no período)", M + 3, tam, normal, cinza); y -= lh; }
      for (const linha of s.linhas) {
        const celulas = larg.map((w, i) => quebrar(textoDaCelula(linha[i] ?? null), normal, tam, w - 6));
        const alt = Math.max(...celulas.map((c) => c.length)) * lh;
        garantir(alt + 2);
        let cx = M + 3;
        celulas.forEach((linhasCel, i) => {
          const dinheiro = s.colunas[i].dinheiro;
          linhasCel.forEach((t, k) => {
            const px = dinheiro ? cx + larg[i] - 6 - normal.widthOfTextAtSize(t, tam) : cx;
            page.drawText(t, { x: px, y: y - k * lh, size: tam, font: normal, color: rgb(0.1, 0.1, 0.1) });
          });
          cx += larg[i];
        });
        y -= alt;
        page.drawLine({ start: { x: M, y: y + 3 }, end: { x: W - M, y: y + 3 }, thickness: 0.3, color: claro });
      }
    } else if (s.tipo === "barras") {
      const max = Math.max(1, ...s.barras.map((b) => Math.abs(b.centavos)));
      const colRot = 150, colVal = 70, areaBarra = util - colRot - colVal - 8;
      for (const b of s.barras) {
        garantir(16);
        escrever(quebrar(b.rotulo, normal, 9, colRot - 6)[0], M, 9, normal);
        const w = Math.max(1, (Math.abs(b.centavos) / max) * areaBarra);
        page.drawRectangle({ x: M + colRot, y: y - 2, width: w, height: 9, color: b.centavos < 0 ? rgb(0.7, 0.2, 0.2) : vinho });
        const v = seguro(formatBRL(b.centavos));
        escrever(v, W - M - normal.widthOfTextAtSize(v, 9), 9, normal);
        y -= 15;
      }
    } else if (s.tipo === "fotos") {
      if (s.itens.length === 0) { escrever("(nenhuma)", M, 9, normal, cinza); y -= 13; }
      const colunaL = (util - 14) / 2;
      for (let i = 0; i < s.itens.length; i += 2) {
        const par = s.itens.slice(i, i + 2);
        // medidas de cada foto (cabe numa coluna, no máximo 230pt de altura)
        const blocos = await Promise.all(par.map(async (it) => {
          const f = fotos.get(it.evidenceId);
          let img: Awaited<ReturnType<typeof pdf.embedJpg>> | null = null;
          if (f) { try { img = await pdf.embedJpg(f.jpeg); } catch { img = null; } }
          const esc = img ? Math.min(colunaL / img.width, 230 / img.height) : 1;
          const w = img ? img.width * esc : 0, h = img ? img.height * esc : 40;
          return { it, img, w, h, legenda: quebrar(it.legenda, normal, 8, colunaL) };
        }));
        const alt = Math.max(...blocos.map((b) => b.h + 12 + b.legenda.length * 10)) + 8;
        garantir(alt);
        blocos.forEach((b, k) => {
          const x = M + k * (colunaL + 14);
          if (b.img) page.drawImage(b.img, { x, y: y - b.h, width: b.w, height: b.h });
          else page.drawText("(foto indisponível)", { x, y: y - 14, size: 8, font: normal, color: cinza });
          b.legenda.forEach((l, n) => page.drawText(l, { x, y: y - b.h - 11 - n * 10, size: 8, font: normal, color: rgb(0.1, 0.1, 0.1) }));
        });
        y -= alt;
      }
    } else {
      for (const p of s.paragrafos) for (const l of quebrar(p, normal, 10, util)) { garantir(14); escrever(l, M, 10, normal); y -= 13; }
    }
    y -= 6;
  }

  // rodapé com número de página
  const geradoEm = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const paginas = pdf.getPages();
  paginas.forEach((p, i) => {
    p.drawText(seguro(`Gerado em ${geradoEm} · página ${i + 1} de ${paginas.length}`), { x: M, y: 22, size: 8, font: normal, color: cinza });
  });
  return pdf.save();
}

// ---------------------------------------------------------------------------
// EXCEL (.xlsx) — números de verdade nas colunas de dinheiro
// ---------------------------------------------------------------------------
const FORMATO_REAL = '"R$" #,##0.00';

export async function paraExcel(doc: Documento, fotos: FotosPreparadas = new Map()): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "La Mia Dolce Vita";
  wb.created = new Date();
  const ws = wb.addWorksheet("Relatório", { views: [{ showGridLines: false }] });
  ws.getColumn(1).width = 38;
  for (let c = 2; c <= 10; c++) ws.getColumn(c).width = 20;
  const negrito = { bold: true } as const;
  const preencher = (celula: ExcelJS.Cell, v: Celula) => {
    if (ehDinheiro(v)) { celula.value = v.c / 100; celula.numFmt = FORMATO_REAL; }
    else celula.value = typeof v === "string" ? neutralizarFormula(v) : (v as number | null);
  };

  ws.addRow([`La Mia Dolce Vita — ${doc.modulo ?? "Delivery"}`]).font = { size: 9, color: { argb: "FF666666" } };
  ws.addRow([doc.titulo]).font = { bold: true, size: 15, color: { argb: "FF731F2E" } };
  if (doc.subtitulo) ws.addRow([doc.subtitulo]).font = { color: { argb: "FF666666" } };

  for (const s of doc.secoes) {
    ws.addRow([]);
    if (s.titulo) ws.addRow([s.titulo]).font = { bold: true, size: 12, color: { argb: "FF731F2E" } };
    if (s.tipo === "linhas") {
      for (const l of s.linhas) {
        const r = ws.addRow([l.rotulo, null]);
        preencher(r.getCell(2), l.valor);
        r.getCell(2).alignment = { horizontal: "right" };
        if (l.destaque) r.font = negrito;
      }
    } else if (s.tipo === "tabela") {
      const cab = ws.addRow(s.colunas.map((c) => c.titulo));
      cab.font = negrito;
      cab.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDE6DC" } }; });
      for (const linha of s.linhas) {
        const r = ws.addRow(s.colunas.map(() => null));
        s.colunas.forEach((_, i) => preencher(r.getCell(i + 1), linha[i] ?? null));
      }
    } else if (s.tipo === "barras") {
      const cab = ws.addRow(["Item", "Valor"]);
      cab.font = negrito;
      for (const b of s.barras) { const r = ws.addRow([b.rotulo, null]); preencher(r.getCell(2), { c: b.centavos }); }
    } else if (s.tipo === "fotos") {
      if (s.itens.length === 0) ws.addRow(["(nenhuma)"]);
      for (const it of s.itens) {
        const cab = ws.addRow([it.legenda]);
        cab.font = negrito;
        cab.alignment = { wrapText: true, vertical: "top" };
        const f = fotos.get(it.evidenceId);
        if (!f) { ws.addRow(["(foto indisponível)"]); continue; }
        const w = Math.min(360, f.largura), h = Math.round((f.altura / f.largura) * w);
        const idImg = wb.addImage({ buffer: f.jpeg as unknown as ExcelJS.Buffer, extension: "jpeg" });
        const linhaInicial = ws.rowCount; // a imagem começa logo abaixo da legenda
        ws.addImage(idImg, { tl: { col: 0, row: linhaInicial }, ext: { width: w, height: h } });
        const linhas = Math.ceil(h / 20) + 1;
        for (let k = 0; k < linhas; k++) ws.addRow([]);
      }
    } else {
      for (const p of s.paragrafos) ws.addRow([p]);
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const slugArquivo = (t: string) =>
  t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "relatorio";

/** CSV (separador ";", com BOM pro Excel em português abrir os acentos). Junta todas as tabelas do documento; códigos ficam como texto; fórmulas são neutralizadas. */
export function paraCsv(doc: Documento): string {
  const campo = (v: Celula) => {
    const t = neutralizarFormula(v === null || v === undefined ? "" : ehDinheiro(v) ? (v.c / 100).toFixed(2).replace(".", ",") : String(v));
    return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const linhas: string[] = [];
  for (const s of doc.secoes) {
    if (s.tipo !== "tabela") continue;
    if (linhas.length && s.titulo) linhas.push("");
    if (s.titulo && doc.secoes.filter((x) => x.tipo === "tabela").length > 1) linhas.push(campo(s.titulo));
    linhas.push(s.colunas.map((c) => campo(c.titulo)).join(";"));
    for (const l of s.linhas) linhas.push(s.colunas.map((_, i) => campo(l[i] ?? null)).join(";"));
  }
  return "\ufeff" + linhas.join("\r\n");
}
