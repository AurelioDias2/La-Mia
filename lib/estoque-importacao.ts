import { createHash } from "crypto";
import ExcelJS from "exceljs";
import { Prisma, PrismaClient, StockItemType, StockUnit } from "@prisma/client";
import { aplicarMovimentos, dataOperacional, erro, escolherLocal, type Tx } from "@/lib/estoque-core";
import { criarItem, itemPorCodigo } from "@/lib/estoque-itens";
import { salvarFornecedor } from "@/lib/estoque-compras";
import { lerQuantidade, normalizarBusca, type Unidade } from "@/lib/estoque-unidades";
import { parseBRL } from "@/lib/money";

// Importação das planilhas do sistema antigo (MarketUP): primeiro uma PRÉVIA (nada é gravado), depois a confirmação.
// Reimportar o mesmo arquivo não duplica item nem saldo: o item é achado pelo id de origem/código e o saldo inicial tem chave única.

export type Planilha = { cabecalho: string[]; linhas: { numero: number; celulas: string[]; numericos: boolean[] }[] };

/** CSV simples (aceita ; ou , e aspas). Tudo como TEXTO, pra não perder zero à esquerda de código. */
export function lerCsv(texto: string): Planilha {
  const limpo = texto.replace(/^﻿/, "");
  const primeira = limpo.split(/\r?\n/, 1)[0] ?? "";
  const sep = (primeira.match(/;/g)?.length ?? 0) >= (primeira.match(/,/g)?.length ?? 0) ? ";" : ",";
  const linhas: string[][] = [];
  let campo = "", linha: string[] = [], aspas = false;
  for (let i = 0; i < limpo.length; i++) {
    const c = limpo[i];
    if (aspas) {
      if (c === '"' && limpo[i + 1] === '"') { campo += '"'; i++; } else if (c === '"') aspas = false; else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && limpo[i + 1] === "\n") i++; linha.push(campo); campo = ""; if (linha.some((x) => x.trim())) linhas.push(linha); linha = []; }
    else campo += c;
  }
  if (campo || linha.length) { linha.push(campo); if (linha.some((x) => x.trim())) linhas.push(linha); }
  const [cab, ...resto] = linhas;
  return { cabecalho: (cab ?? []).map((x) => x.trim()), linhas: resto.map((c, i) => ({ numero: i + 2, celulas: c.map((x) => x.trim()), numericos: c.map(() => false) })) };
}

export async function lerXlsx(buf: Buffer): Promise<Planilha> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  const ws = wb.worksheets[0];
  if (!ws) throw erro("ARQUIVO_VAZIO", "A planilha está vazia.");
  const texto = (v: ExcelJS.CellValue): { t: string; num: boolean } => {
    if (v === null || v === undefined) return { t: "", num: false };
    if (typeof v === "number") return { t: String(v), num: true };
    if (v instanceof Date) return { t: v.toISOString().slice(0, 10), num: false };
    if (typeof v === "object" && "result" in v) return { t: String((v as { result?: unknown }).result ?? ""), num: typeof (v as { result?: unknown }).result === "number" };
    if (typeof v === "object" && "text" in v) return { t: String((v as { text: unknown }).text), num: false };
    return { t: String(v).trim(), num: false };
  };
  const todas: { t: string; num: boolean }[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const v = Array.isArray(row.values) ? row.values.slice(1) : [];
    todas.push(Array.from({ length: Math.max(v.length, ws.columnCount) }, (_, i) => texto(v[i] as ExcelJS.CellValue)));
  });
  const [cab, ...resto] = todas;
  return { cabecalho: (cab ?? []).map((c) => c.t), linhas: resto.filter((r) => r.some((c) => c.t)).map((r, i) => ({ numero: i + 2, celulas: r.map((c) => c.t), numericos: r.map((c) => c.num) })) };
}

const CAMPOS: Record<string, string[]> = {
  sourceId: ["id", "id produto", "id do produto", "id origem", "codigo marketup", "id marketup"],
  code: ["codigo de barras", "cod barras", "codigo barras", "ean", "gtin", "barras", "sku", "codigo", "cod", "codigo do produto"],
  name: ["nome", "produto", "descricao", "nome do produto", "descricao do produto"],
  unit: ["unidade", "un", "und", "unidade de medida", "unid"],
  category: ["categoria", "grupo", "departamento", "familia"],
  cost: ["custo", "preco de custo", "custo unitario", "valor de custo"],
  min: ["estoque minimo", "minimo", "estoque min"],
  qty: ["saldo", "estoque", "estoque atual", "quantidade", "qtd", "saldo atual"],
  type: ["tipo", "tipo do item"],
  supplier: ["fornecedor", "fornecedor principal"],
  contact: ["contato", "responsavel"],
  phone: ["telefone", "celular", "whatsapp", "fone"],
  email: ["email", "e-mail"],
};

function mapaDeColunas(cab: string[]) {
  const m: Record<string, number> = {};
  cab.forEach((h, i) => {
    const n = normalizarBusca(h);
    for (const [campo, nomes] of Object.entries(CAMPOS)) if (m[campo] === undefined && nomes.includes(n)) m[campo] = i;
  });
  return m;
}

const UNIDADES: Record<string, StockUnit> = { kg: "KG", quilo: "KG", quilos: "KG", kilo: "KG", g: "G", gr: "G", grama: "G", gramas: "G", l: "L", lt: "L", litro: "L", litros: "L", ml: "ML", mililitro: "ML", un: "UN", und: "UN", unid: "UN", unidade: "UN", unidades: "UN", pc: "UN", peca: "UN" };
const TIPOS: Record<string, StockItemType> = { ingrediente: "INGREDIENTE", insumo: "INGREDIENTE", "materia prima": "INGREDIENTE", embalagem: "EMBALAGEM", mercadoria: "MERCADORIA", revenda: "MERCADORIA", fabricado: "PRODUTO_FABRICADO", "produto fabricado": "PRODUTO_FABRICADO", "produto acabado": "PRODUTO_FABRICADO" };

export type LinhaPrevia = {
  linha: number; status: "NOVO" | "EXISTE" | "DUPLICADO_NO_ARQUIVO" | "ERRO"; nome: string; codigo: string | null; sourceId: string | null; unidade: string | null; saldo: string | null; avisos: string[]; erros: string[]; itemId?: string;
};

type Parsed = { linha: number; sourceId: string | null; codigo: string | null; nome: string; unit: StockUnit; type: StockItemType; category: string | null; costCents: number | null; minQty: Prisma.Decimal | null; qty: Prisma.Decimal | null; fornecedor: string | null };

/** Valida as linhas SEM gravar nada: devolve o que seria criado, o que já existe, duplicados, vazios e erros por linha. */
export async function previaProdutos(tx: Tx, plan: Planilha) {
  const col = mapaDeColunas(plan.cabecalho);
  if (col.name === undefined) throw erro("SEM_COLUNA_NOME", "Não achei a coluna do nome do produto (use “Nome”, “Produto” ou “Descrição” no cabeçalho).");
  const vistos = new Set<string>();
  const previa: LinhaPrevia[] = [];
  const validas: Parsed[] = [];
  const pega = (cel: string[], campo: string) => (col[campo] === undefined ? "" : (cel[col[campo]] ?? "").trim());
  for (const l of plan.linhas) {
    const nome = pega(l.celulas, "name");
    const codigoBruto = pega(l.celulas, "code");
    const sourceId = pega(l.celulas, "sourceId") || null;
    const avisos: string[] = [], erros: string[] = [];
    if (!nome) erros.push("Nome vazio.");
    const unTxt = normalizarBusca(pega(l.celulas, "unit"));
    let unit: StockUnit | null = null;
    if (!unTxt) erros.push("Unidade vazia.");
    else if (!UNIDADES[unTxt]) erros.push(`Unidade “${pega(l.celulas, "unit")}” não é compatível (use kg, g, L, mL ou un; caixas/sacos viram “apresentação de compra”).`);
    else unit = UNIDADES[unTxt];
    const tipoTxt = normalizarBusca(pega(l.celulas, "type"));
    const type = tipoTxt ? TIPOS[tipoTxt] : "INGREDIENTE";
    if (tipoTxt && !type) erros.push(`Tipo “${pega(l.celulas, "type")}” desconhecido.`);
    const qtdTxt = pega(l.celulas, "qty");
    let qty: Prisma.Decimal | null = null;
    if (qtdTxt) {
      qty = lerQuantidade(qtdTxt);
      if (qty === null) erros.push(`Saldo “${qtdTxt}” não é um número.`);
      else if (qty.lt(0)) erros.push("Saldo negativo: acerte na contagem antes de importar.");
    }
    const minTxt = pega(l.celulas, "min");
    const minQty = minTxt ? lerQuantidade(minTxt) : null;
    if (minTxt && (minQty === null || minQty.lt(0))) erros.push(`Estoque mínimo “${minTxt}” inválido.`);
    const custoTxt = pega(l.celulas, "cost");
    const costCents = custoTxt ? parseBRL(custoTxt) : null;
    if (custoTxt && costCents === null) erros.push(`Custo “${custoTxt}” inválido.`);
    if (col.code !== undefined && l.numericos[col.code] && codigoBruto.length > 0 && codigoBruto.length < 8) avisos.push("Código lido como número: se tinha zero à esquerda ele pode ter se perdido (formate a coluna como TEXTO na planilha).");
    const codigo = codigoBruto.replace(/\s+/g, "") || null;
    if (!codigo && !sourceId) avisos.push("Sem código nem id de origem: o item será reconhecido só pelo nome (e ganhará um código interno LM-…).");

    const chave = sourceId ? `id:${sourceId}` : codigo ? `cod:${codigo}` : `nome:${normalizarBusca(nome)}`;
    let status: LinhaPrevia["status"] = "NOVO";
    let itemId: string | undefined;
    if (erros.length) status = "ERRO";
    else if (vistos.has(chave)) { status = "DUPLICADO_NO_ARQUIVO"; avisos.push("Repetido no arquivo: só a primeira linha vale."); }
    else {
      vistos.add(chave);
      const existente = (sourceId ? await tx.stockItem.findUnique({ where: { sourceId } }) : null) ?? (codigo ? await itemPorCodigo(tx, codigo) : null) ?? (!codigo && !sourceId ? await tx.stockItem.findFirst({ where: { name: { equals: nome, mode: "insensitive" } } }) : null);
      if (existente) { status = "EXISTE"; itemId = existente.id; }
    }
    previa.push({ linha: l.numero, status, nome, codigo, sourceId, unidade: unit, saldo: qty?.toString() ?? null, avisos, erros, itemId });
    if (status === "NOVO" || status === "EXISTE") validas.push({ linha: l.numero, sourceId, codigo, nome, unit: unit!, type: type!, category: pega(l.celulas, "category") || null, costCents, minQty, qty, fornecedor: pega(l.celulas, "supplier") || null });
  }
  const resumo = { total: previa.length, novos: previa.filter((p) => p.status === "NOVO").length, existentes: previa.filter((p) => p.status === "EXISTE").length, duplicados: previa.filter((p) => p.status === "DUPLICADO_NO_ARQUIVO").length, erros: previa.filter((p) => p.status === "ERRO").length, comAviso: previa.filter((p) => p.avisos.length).length };
  return { previa, validas, resumo };
}

export const hashDoArquivo = (buf: Buffer | string) => createHash("sha256").update(buf).digest("hex");

/**
 * Grava só as linhas válidas. Item novo ganha código interno e (se houver) saldo inicial como movimento ÚNICO por item/local.
 * Em pedaços pequenos (cada um é uma transação), pra planilha grande não estourar o tempo.
 */
export async function importarProdutos(db: PrismaClient, p: { userId: string; plan: Planilha; fileName?: string | null; fileHash: string; locationId?: string | null }) {
  const { previa, validas, resumo } = await previaProdutos(db, p.plan);
  const loc = await escolherLocal(db, p.locationId);
  let criados = 0, saldos = 0, jaExistiam = 0;
  const dia = dataOperacional();
  for (let i = 0; i < validas.length; i += 20) {
    await db.$transaction(async (tx) => {
      for (const v of validas.slice(i, i + 20)) {
        let item = (v.sourceId ? await tx.stockItem.findUnique({ where: { sourceId: v.sourceId } }) : null) ?? (v.codigo ? await itemPorCodigo(tx, v.codigo) : null);
        if (!item && !v.codigo && !v.sourceId) item = await tx.stockItem.findFirst({ where: { name: { equals: v.nome, mode: "insensitive" } } });
        if (item) jaExistiam += 1;
        else {
          let supplierId: string | null = null;
          if (v.fornecedor) supplierId = (await tx.stockSupplier.findUnique({ where: { name: v.fornecedor } }))?.id ?? (await salvarFornecedor(tx, { userId: p.userId, name: v.fornecedor })).id;
          item = await criarItem(tx, { userId: p.userId, name: v.nome, type: v.type, unit: v.unit, category: v.category, codigos: v.codigo ? [{ code: v.codigo }] : [], costCents: v.costCents, minQty: v.minQty, sourceId: v.sourceId, supplierId });
          criados += 1;
        }
        if (v.qty && v.qty.gt(0) && item.controlled) {
          const r = await aplicarMovimentos(tx, [{ itemId: item.id, locationId: loc.id, quantity: v.qty, kind: "ENTRADA", reason: "IMPORTACAO", note: "Saldo inicial importado", operationalDate: dia, userId: p.userId, refType: "IMPORTACAO", refId: p.fileHash, idempotencyKey: `saldo-import:${item.id}:${loc.id}` }]);
          if (!r.repetido) saldos += 1;
        }
      }
    }, { timeout: 60000 });
  }
  const jaImportado = (await db.stockImport.count({ where: { kind: "PRODUTOS", fileHash: p.fileHash } })) > 0;
  await db.stockImport.create({ data: { kind: "PRODUTOS", fileName: p.fileName ?? null, fileHash: p.fileHash, userId: p.userId, summary: { ...resumo, criados, saldosCriados: saldos, jaExistiam } } });
  return { resumo, criados, saldosCriados: saldos, jaExistiam, jaImportadoAntes: jaImportado, linhasComProblema: previa.filter((l) => l.status === "ERRO" || l.status === "DUPLICADO_NO_ARQUIVO") };
}

/** Fornecedores: nome, contato, telefone, e-mail. Mesmo nome = não duplica. */
export async function importarFornecedores(db: PrismaClient, p: { userId: string; plan: Planilha; fileName?: string | null; fileHash: string }) {
  const col = mapaDeColunas(p.plan.cabecalho);
  const colNome = col.name ?? col.supplier;
  if (colNome === undefined) throw erro("SEM_COLUNA_NOME", "Não achei a coluna do nome do fornecedor (“Nome” ou “Fornecedor”).");
  const pega = (cel: string[], i: number | undefined) => (i === undefined ? "" : (cel[i] ?? "").trim());
  let criados = 0, existentes = 0;
  const problemas: { linha: number; erro: string }[] = [];
  const nomes = new Set<string>();
  for (const l of p.plan.linhas) {
    const nome = pega(l.celulas, colNome);
    if (!nome) { problemas.push({ linha: l.numero, erro: "Nome vazio." }); continue; }
    if (nomes.has(normalizarBusca(nome))) { problemas.push({ linha: l.numero, erro: "Repetido no arquivo." }); continue; }
    nomes.add(normalizarBusca(nome));
    if (await db.stockSupplier.findUnique({ where: { name: nome } })) { existentes += 1; continue; }
    await db.$transaction((tx) => salvarFornecedor(tx, { userId: p.userId, name: nome, contact: pega(l.celulas, col.contact), phone: pega(l.celulas, col.phone), email: pega(l.celulas, col.email), sourceId: pega(l.celulas, col.sourceId) || null }));
    criados += 1;
  }
  await db.stockImport.create({ data: { kind: "FORNECEDORES", fileName: p.fileName ?? null, fileHash: p.fileHash, userId: p.userId, summary: { criados, existentes, problemas: problemas.length } } });
  return { criados, existentes, problemas };
}

export type { Unidade };
