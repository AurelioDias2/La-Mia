import { createHash } from "crypto";
import { XMLParser } from "fast-xml-parser";
import { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { dataOperacional, erro, estornarVarios, isoDia, registrarEntrada, type LinhaEntrada, type Tx } from "@/lib/estoque-core";
import { lerConfig } from "@/lib/estoque-config";
import { adicionarCodigo, itemPorCodigo } from "@/lib/estoque-itens";
import type { LinhaLida, LoteDaNota, NotaLida } from "@/lib/estoque-nota-tipos";
import { converter, D, normalizarBusca, UnidadeIncompativelError, ZERO, type Unidade } from "@/lib/estoque-unidades";

export class NotaDuplicadaError extends RegraDeliveryError {
  constructor(public notaId: string, public statusNota: string, motivo: string) {
    super("NOTA_DUPLICADA", `Esta nota parece já ter sido enviada (${motivo}). ${statusNota === "EFETIVADA" ? "Ela já deu entrada no estoque." : "Ela ainda está em conferência."}`);
  }
}

// ---------------------------------------------------------------------------
// Leitura determinística do XML da NF-e (sem IA: é o caminho mais confiável)
// ---------------------------------------------------------------------------

const arr = <T,>(v: T | T[] | undefined): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const cents = (v: unknown) => (v === undefined || v === null || v === "" ? null : Math.round(Number(v) * 100));
const txt = (v: unknown) => (v === undefined || v === null ? null : String(v).trim() || null);

export function parseNFeXml(xml: string): NotaLida {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", removeNSPrefix: true, parseTagValue: false, processEntities: true });
  let doc: any;
  try { doc = parser.parse(xml); } catch { throw erro("XML_INVALIDO", "Esse arquivo não é um XML de nota fiscal válido."); }
  const inf = doc?.nfeProc?.NFe?.infNFe ?? doc?.NFe?.infNFe;
  if (!inf) throw erro("XML_INVALIDO", "Esse XML não parece ser uma NF-e (não achei os dados da nota).");
  const chave = txt(inf["@_Id"])?.replace(/\D/g, "") ?? null;
  const emit = inf.emit ?? {};
  const ide = inf.ide ?? {};
  const emissao = txt(ide.dhEmi ?? ide.dEmi);
  const tot = inf.total?.ICMSTot ?? {};
  const linhas: LinhaLida[] = arr<any>(inf.det).map((d) => {
    const p = d.prod ?? {};
    const lots: LoteDaNota[] = arr<any>(p.rastro).filter((r) => r?.nLote && r?.dVal).map((r) => ({ code: String(r.nLote), expiresAt: String(r.dVal).slice(0, 10), quantity: String(r.qLote ?? p.qCom ?? "0"), manufacturedAt: r.dFab ? String(r.dFab).slice(0, 10) : null }));
    const ean = [txt(p.cEAN), txt(p.cEANTrib)].find((e) => e && /^\d{8,14}$/.test(e)) ?? null;
    return {
      description: txt(p.xProd) ?? "(sem descrição)", supplierCode: txt(p.cProd), ean, quantity: String(p.qCom ?? "0"), unit: txt(p.uCom)?.toUpperCase() ?? null,
      unitPriceCents: cents(p.vUnCom), totalCents: cents(p.vProd), lots,
    };
  });
  if (!linhas.length) throw erro("XML_INVALIDO", "A nota não tem nenhum produto.");
  return {
    supplierName: txt(emit.xNome), supplierCnpj: txt(emit.CNPJ ?? emit.CPF), number: txt(ide.nNF), series: txt(ide.serie), accessKey: chave && chave.length === 44 ? chave : null,
    issuedAt: emissao ? emissao.slice(0, 10) : null, totalCents: cents(tot.vNF), freightCents: cents(tot.vFrete), discountCents: cents(tot.vDesc), lowConfidence: [], linhas,
  };
}

// ---------------------------------------------------------------------------
// Criar e achar duplicadas
// ---------------------------------------------------------------------------

export const hashDoArquivo = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const soDigitos = (t?: string | null) => (t ? t.replace(/\D/g, "") : null) || null;

async function acharDuplicada(tx: Tx, n: { accessKey: string | null; cnpj: string | null; number: string | null; series: string | null; issuedAt: Date | null; totalCents: number | null; fileHash: string | null }) {
  const vivas = { status: { not: "CANCELADA" } };
  if (n.accessKey) {
    const a = await tx.stockInvoice.findFirst({ where: { accessKey: n.accessKey, ...vivas } });
    if (a) return { nota: a, motivo: "mesma chave de acesso" };
  }
  if (n.cnpj && n.number) {
    const b = await tx.stockInvoice.findFirst({
      where: { supplierCnpj: n.cnpj, number: n.number, series: n.series ?? null, ...vivas, ...(n.issuedAt ? { issuedAt: n.issuedAt } : {}), ...(n.totalCents != null ? { totalCents: n.totalCents } : {}) },
    });
    if (b) return { nota: b, motivo: "mesmo fornecedor, número, série, data e valor" };
  }
  if (n.fileHash) {
    const c = await tx.stockInvoice.findFirst({ where: { fileHash: n.fileHash, ...vivas } });
    if (c) return { nota: c, motivo: "o mesmo arquivo já foi enviado" };
  }
  return null;
}

export async function criarNota(tx: Tx, p: {
  userId: string; kind: "XML" | "PDF" | "FOTO" | "MANUAL"; lida?: NotaLida | null; readStatus?: "LIDO" | "PARCIAL" | "FALHOU" | "MANUAL";
  arquivo?: { nome: string; mime: string; dados: Buffer } | null; confirmarDuplicado?: boolean; locationId?: string | null;
}) {
  const l = p.lida ?? { linhas: [] };
  const cnpj = soDigitos(l.supplierCnpj);
  const emissao = l.issuedAt ? new Date(`${l.issuedAt}T00:00:00.000Z`) : null;
  const hash = p.arquivo ? hashDoArquivo(p.arquivo.dados) : null;
  const dup = await acharDuplicada(tx, { accessKey: l.accessKey ?? null, cnpj, number: l.number ?? null, series: l.series ?? null, issuedAt: emissao, totalCents: l.totalCents ?? null, fileHash: hash });
  if (dup && !p.confirmarDuplicado) throw new NotaDuplicadaError(dup.nota.id, dup.nota.status, dup.motivo);
  const nota = await tx.stockInvoice.create({
    data: {
      kind: p.kind, status: "RASCUNHO", readStatus: p.readStatus ?? (p.lida ? "LIDO" : "MANUAL"), supplierName: l.supplierName?.trim() || null, supplierCnpj: cnpj, number: l.number ?? null, series: l.series ?? null,
      accessKey: dup ? null : l.accessKey ?? null, issuedAt: emissao, totalCents: l.totalCents ?? null, freightCents: l.freightCents ?? null, discountCents: l.discountCents ?? null,
      fileName: p.arquivo?.nome ?? null, fileMime: p.arquivo?.mime ?? null, fileData: p.arquivo?.dados ?? null, fileHash: hash, lowConfidence: l.lowConfidence ?? [],
      duplicateOfId: dup?.nota.id ?? null, createdById: p.userId, locationId: p.locationId ?? null,
      lines: { create: l.linhas.map((x, i) => ({ position: i + 1, description: x.description, supplierCode: x.supplierCode ?? null, ean: soDigitos(x.ean), quantity: D(x.quantity || "0"), unit: x.unit ?? null, unitPriceCents: x.unitPriceCents ?? null, totalCents: x.totalCents ?? null, lots: (x.lots ?? []) as never, lowConfidence: x.lowConfidence ?? [] })) },
    },
    include: { lines: true },
  });
  await aplicarVinculosAprendidos(tx, nota.id);
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_NOTA_ENVIADA", targetType: "StockInvoice", targetId: nota.id, metadata: { tipo: p.kind, leitura: nota.readStatus, duplicada: !!dup } });
  return nota;
}

// ---------------------------------------------------------------------------
// Vínculos nota ↔ item (aprende; nunca cria item sozinho)
// ---------------------------------------------------------------------------

const chavesDaLinha = (l: { supplierCode: string | null; ean: string | null; description: string }) =>
  [l.supplierCode ? `cod:${l.supplierCode.trim()}` : null, l.ean ? `ean:${l.ean}` : null, `desc:${normalizarBusca(l.description)}`].filter((x): x is string => !!x);

async function aplicarVinculosAprendidos(tx: Tx, notaId: string) {
  const nota = await tx.stockInvoice.findUniqueOrThrow({ where: { id: notaId }, include: { lines: true } });
  for (const l of nota.lines) {
    if (l.itemId) continue;
    let itemId: string | null = null;
    if (l.ean) itemId = (await itemPorCodigo(tx, l.ean))?.id ?? null;
    if (!itemId) {
      const link = await tx.stockInvoiceLink.findFirst({ where: { supplierCnpj: nota.supplierCnpj ?? "", key: { in: chavesDaLinha(l) } } });
      itemId = link?.itemId ?? null;
    }
    if (itemId) await tx.stockInvoiceLine.update({ where: { id: l.id }, data: { itemId } });
  }
}

/** Sugestões por semelhança de nome (para a pessoa confirmar). Não vincula sozinho. */
export async function sugerirItens(tx: Tx, descricao: string, limite = 3) {
  const palavras = normalizarBusca(descricao).split(" ").filter((w) => w.length >= 3);
  if (!palavras.length) return [];
  const itens = await tx.stockItem.findMany({ where: { active: true, OR: palavras.slice(0, 4).map((w) => ({ searchText: { contains: w } })) }, select: { id: true, name: true, unit: true, searchText: true, internalCode: true }, take: 60 });
  return itens
    .map((i) => ({ id: i.id, name: i.name, unit: i.unit as Unidade, internalCode: i.internalCode, pontos: palavras.filter((w) => i.searchText.includes(w)).length }))
    .sort((a, b) => b.pontos - a.pontos).slice(0, limite).map(({ pontos: _p, ...r }) => r);
}

// ---------------------------------------------------------------------------
// Conferência
// ---------------------------------------------------------------------------

export type EdicaoLinha = {
  id?: string; description?: string; itemId?: string | null; receivedQty?: string | null; checked?: boolean; lots?: LoteDaNota[]; divergenceNote?: string | null;
  quantity?: string; unit?: string | null; unitPriceCents?: number | null; totalCents?: number | null; ean?: string | null; supplierCode?: string | null;
};

async function notaEditavel(tx: Tx, id: string) {
  const n = await tx.stockInvoice.findUnique({ where: { id } });
  if (!n) throw erro("NAO_ENCONTRADA", "Nota não encontrada.");
  if (!["RASCUNHO", "EM_CONFERENCIA"].includes(n.status)) throw erro("NOTA_FECHADA", n.status === "EFETIVADA" ? "Essa nota já deu entrada no estoque." : "Essa nota foi cancelada.");
  return n;
}

/**
 * Salva a conferência (rascunho parcial: pode parar e voltar). Preço e total só o Gestor altera — para o operador esses campos são ignorados.
 * `linhas` = lista COMPLETA: id existente atualiza, sem id cria, o que não vier é removido.
 */
export async function atualizarNota(tx: Tx, p: {
  id: string; userId: string; gestor: boolean;
  cabecalho?: { supplierName?: string | null; supplierCnpj?: string | null; number?: string | null; series?: string | null; issuedAt?: string | null; totalCents?: number | null; note?: string | null; locationId?: string | null };
  linhas?: EdicaoLinha[];
}) {
  const nota = await notaEditavel(tx, p.id);
  const c = p.cabecalho;
  if (c) {
    const data: Prisma.StockInvoiceUpdateInput = {};
    if (c.supplierName !== undefined) data.supplierName = c.supplierName?.trim() || null;
    if (c.supplierCnpj !== undefined) data.supplierCnpj = soDigitos(c.supplierCnpj);
    if (c.number !== undefined) data.number = c.number?.trim() || null;
    if (c.series !== undefined) data.series = c.series?.trim() || null;
    if (c.issuedAt !== undefined) data.issuedAt = c.issuedAt ? new Date(`${c.issuedAt}T00:00:00.000Z`) : null;
    if (c.note !== undefined) data.note = c.note?.trim() || null;
    if (c.locationId !== undefined) data.locationId = c.locationId;
    if (c.totalCents !== undefined && p.gestor) data.totalCents = c.totalCents;
    await tx.stockInvoice.update({ where: { id: p.id }, data });
  }
  if (p.linhas) {
    const atuais = await tx.stockInvoiceLine.findMany({ where: { invoiceId: p.id } });
    const manter = new Set(p.linhas.map((l) => l.id).filter((x): x is string => !!x));
    await tx.stockInvoiceLine.deleteMany({ where: { invoiceId: p.id, id: { notIn: [...manter] } } });
    let pos = 1;
    for (const l of p.linhas) {
      const dados: Prisma.StockInvoiceLineUncheckedUpdateInput = { position: pos++ };
      if (l.description !== undefined) dados.description = l.description.trim();
      if (l.itemId !== undefined) dados.itemId = l.itemId;
      if (l.receivedQty !== undefined) dados.receivedQty = l.receivedQty === null || l.receivedQty === "" ? null : D(l.receivedQty);
      if (l.checked !== undefined) dados.checked = l.checked;
      if (l.lots !== undefined) dados.lots = l.lots as never;
      if (l.divergenceNote !== undefined) dados.divergenceNote = l.divergenceNote?.trim() || null;
      if (l.quantity !== undefined) dados.quantity = D(l.quantity || "0");
      if (l.unit !== undefined) dados.unit = l.unit?.toUpperCase() ?? null;
      if (l.ean !== undefined) dados.ean = soDigitos(l.ean);
      if (l.supplierCode !== undefined) dados.supplierCode = l.supplierCode;
      if (p.gestor) {
        if (l.unitPriceCents !== undefined) dados.unitPriceCents = l.unitPriceCents;
        if (l.totalCents !== undefined) dados.totalCents = l.totalCents;
      }
      if (l.id && atuais.some((a) => a.id === l.id)) await tx.stockInvoiceLine.update({ where: { id: l.id }, data: dados });
      else await tx.stockInvoiceLine.create({ data: { invoiceId: p.id, position: pos - 1, description: l.description?.trim() || "(item)", quantity: D(l.quantity || "0"), unit: l.unit?.toUpperCase() ?? null, itemId: l.itemId ?? null, receivedQty: l.receivedQty ? D(l.receivedQty) : null, checked: l.checked ?? false, lots: (l.lots ?? []) as never, ean: soDigitos(l.ean), supplierCode: l.supplierCode ?? null, divergenceNote: l.divergenceNote?.trim() || null, ...(p.gestor ? { unitPriceCents: l.unitPriceCents ?? null, totalCents: l.totalCents ?? null } : {}) } });
    }
  }
  if (nota.status === "RASCUNHO") await tx.stockInvoice.update({ where: { id: p.id }, data: { status: "EM_CONFERENCIA" } });
  return obterNota(tx, p.id, p.gestor);
}

/** Quantidade da nota convertida para a unidade do item (null se a unidade da nota não é convertível: CX, SC, PC…). */
function quantidadeNaUnidadeDoItem(qtd: Prisma.Decimal, unidadeNota: string | null, unidadeItem: Unidade): Prisma.Decimal | null {
  if (!unidadeNota) return null;
  const u = ({ KG: "KG", G: "G", GR: "G", L: "L", LT: "L", ML: "ML", UN: "UN", UND: "UN", UNID: "UN", PC: "UN", PCT: "UN" } as Record<string, Unidade>)[unidadeNota.toUpperCase()];
  if (!u) return null;
  try { return converter(qtd, u, unidadeItem); } catch (e) { if (e instanceof UnidadeIncompativelError) return null; throw e; }
}

export async function obterNota(tx: Tx, id: string, verCustos: boolean) {
  const n = await tx.stockInvoice.findUnique({ where: { id }, include: { lines: { orderBy: { position: "asc" } } } });
  if (!n) throw erro("NAO_ENCONTRADA", "Nota não encontrada.");
  const itens = new Map((await tx.stockItem.findMany({ where: { id: { in: n.lines.map((l) => l.itemId).filter((x): x is string => !!x) } }, select: { id: true, name: true, unit: true, trackLots: true, internalCode: true } })).map((i) => [i.id, i]));
  const users = new Map((await tx.user.findMany({ where: { id: { in: [n.createdById, ...(n.effectedById ? [n.effectedById] : [])] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  const linhas = [];
  for (const l of n.lines) {
    const it = l.itemId ? itens.get(l.itemId) : null;
    const sugerida = it ? quantidadeNaUnidadeDoItem(l.quantity, l.unit, it.unit as Unidade) : null;
    linhas.push({
      id: l.id, position: l.position, description: l.description, supplierCode: l.supplierCode, ean: l.ean, quantity: l.quantity.toString(), unit: l.unit,
      unitPriceCents: verCustos ? l.unitPriceCents : null, totalCents: verCustos ? l.totalCents : null,
      itemId: l.itemId, itemNome: it?.name ?? null, itemUnidade: it?.unit ?? null, itemControlaLote: it?.trackLots ?? false,
      receivedQty: l.receivedQty?.toString() ?? null, quantidadeSugerida: sugerida?.toString() ?? null, checked: l.checked, lots: (l.lots ?? []) as unknown as LoteDaNota[],
      lowConfidence: l.lowConfidence, divergenceNote: l.divergenceNote,
      sugestoes: l.itemId || n.status === "EFETIVADA" || n.status === "CANCELADA" ? [] : await sugerirItens(tx, l.description),
    });
  }
  return {
    id: n.id, kind: n.kind, status: n.status, readStatus: n.readStatus, supplierName: n.supplierName, supplierCnpj: n.supplierCnpj, number: n.number, series: n.series, accessKey: n.accessKey,
    issuedAt: n.issuedAt ? isoDia(n.issuedAt) : null, totalCents: verCustos ? n.totalCents : null, freightCents: verCustos ? n.freightCents : null, note: n.note, lowConfidence: n.lowConfidence, divergence: n.divergence,
    duplicateOfId: n.duplicateOfId, temArquivo: !!n.fileMime, arquivoNome: n.fileName, arquivoMime: n.fileMime, criadaPor: users.get(n.createdById) ?? "?", criadaEm: n.createdAt.toISOString(),
    efetivadaPor: n.effectedById ? users.get(n.effectedById) ?? "?" : null, efetivadaEm: n.effectedAt?.toISOString() ?? null, locationId: n.locationId, linhas,
  };
}

export async function listarNotas(tx: Tx, f: { status?: string | null; q?: string | null }) {
  const termo = f.q?.trim();
  const rows = await tx.stockInvoice.findMany({
    where: { ...(f.status ? { status: f.status } : {}), ...(termo ? { OR: [{ supplierName: { contains: termo, mode: "insensitive" } }, { number: { contains: termo } }, { accessKey: { contains: termo.replace(/\D/g, "") || "x" } }] } : {}) },
    orderBy: { createdAt: "desc" }, take: 200, select: { id: true, kind: true, status: true, readStatus: true, supplierName: true, number: true, issuedAt: true, createdAt: true, duplicateOfId: true, divergence: true, _count: { select: { lines: true } } },
  });
  return rows.map((r) => ({ id: r.id, kind: r.kind, status: r.status, readStatus: r.readStatus, fornecedor: r.supplierName, numero: r.number, emissao: r.issuedAt ? isoDia(r.issuedAt) : null, criadaEm: r.createdAt.toISOString(), duplicada: !!r.duplicateOfId, divergencia: !!r.divergence, linhas: r._count.lines }));
}

const somaLotes = (lots: LoteDaNota[]) => lots.reduce((a, l) => a.add(D(l.quantity || "0")), ZERO);

/**
 * Dá entrada no estoque. Só passa quando TUDO foi conferido: cada linha marcada, ligada a um item, com a quantidade recebida,
 * lote e validade (se o item controla) somando certo, e justificativa quando o recebido difere do que a nota diz. Nada parcial: tudo ou nada.
 */
export async function efetivarNota(tx: Tx, p: { id: string; userId: string }) {
  const nota = await tx.stockInvoice.findUnique({ where: { id: p.id }, include: { lines: { orderBy: { position: "asc" } } } });
  if (!nota) throw erro("NAO_ENCONTRADA", "Nota não encontrada.");
  if (nota.status === "EFETIVADA") throw erro("JA_EFETIVADA", "Essa nota já deu entrada no estoque.");
  if (nota.status === "CANCELADA") throw erro("NOTA_CANCELADA", "Essa nota foi cancelada.");
  if (!nota.lines.length) throw erro("NOTA_VAZIA", "A nota não tem nenhum item.");
  const itens = new Map((await tx.stockItem.findMany({ where: { id: { in: nota.lines.map((l) => l.itemId).filter((x): x is string => !!x) } } })).map((i) => [i.id, i]));
  const hoje = dataOperacional();
  const problemas: string[] = [];
  const divergencias: string[] = [];
  const entradas: { linha: (typeof nota.lines)[number]; itens: LinhaEntrada[] }[] = [];
  for (const l of nota.lines) {
    const nome = l.description;
    const it = l.itemId ? itens.get(l.itemId) : null;
    if (!l.checked) { problemas.push(`“${nome}”: falta marcar como conferido.`); continue; }
    if (!it) { problemas.push(`“${nome}”: escolha a qual item do estoque ela corresponde.`); continue; }
    if (!it.active) { problemas.push(`“${nome}”: o item ${it.name} está inativo.`); continue; }
    if (!l.receivedQty || l.receivedQty.lte(0)) { problemas.push(`“${nome}”: informe a quantidade que chegou.`); continue; }
    const esperado = quantidadeNaUnidadeDoItem(l.quantity, l.unit, it.unit as Unidade);
    if (esperado && !esperado.equals(l.receivedQty)) {
      if (!l.divergenceNote?.trim()) { problemas.push(`“${nome}”: a nota diz ${esperado.toString()} e chegou ${l.receivedQty.toString()} — escreva o motivo da diferença.`); continue; }
      divergencias.push(`${nome}: nota ${esperado.toString()} × recebido ${l.receivedQty.toString()} (${l.divergenceNote.trim()})`);
    } else if (l.divergenceNote?.trim()) divergencias.push(`${nome}: ${l.divergenceNote.trim()}`);
    const lots = ((l.lots ?? []) as unknown as LoteDaNota[]).filter((x) => x.code?.trim() || x.expiresAt || D(x.quantity || "0").gt(0));
    for (const lt of lots) if (!lt.code?.trim() || !lt.expiresAt || !/^\d{4}-\d{2}-\d{2}$/.test(lt.expiresAt) || D(lt.quantity || "0").lte(0)) problemas.push(`“${nome}”: cada lote precisa de código, validade e quantidade.`);
    if (it.trackLots && !lots.length) { problemas.push(`“${nome}”: ${it.name} controla lote — informe lote e validade.`); continue; }
    if (lots.length && !somaLotes(lots).equals(l.receivedQty)) { problemas.push(`“${nome}”: os lotes somam ${somaLotes(lots).toString()} e chegou ${l.receivedQty.toString()}.`); continue; }
    if (lots.some((x) => x.expiresAt && new Date(`${x.expiresAt}T00:00:00.000Z`) < hoje) && !l.divergenceNote?.trim()) { problemas.push(`“${nome}”: tem lote já vencido — escreva o motivo de dar entrada assim mesmo (ou corrija a validade).`); continue; }
    const base = esperado ?? l.receivedQty;
    const custo = l.totalCents != null && base.gt(0) ? Math.round(l.totalCents / base.toNumber()) : l.unitPriceCents != null && (!l.unit || esperado?.equals(l.quantity)) ? l.unitPriceCents : null;
    const comum = { costCents: custo, note: `NF ${nota.number ?? "s/n"}` };
    const partes: LinhaEntrada[] = lots.length
      ? lots.map((lt) => ({ itemId: it.id, quantity: D(lt.quantity), lotCode: lt.code.trim(), expiresAt: new Date(`${lt.expiresAt}T00:00:00.000Z`), lotExtra: { supplierName: nota.supplierName, invoiceId: nota.id, unitCostCents: custo, manufacturedAt: lt.manufacturedAt ? new Date(`${lt.manufacturedAt}T00:00:00.000Z`) : null }, ...comum }))
      : [{ itemId: it.id, quantity: l.receivedQty, ...comum }];
    entradas.push({ linha: l, itens: partes });
  }
  if (problemas.length) throw erro("NOTA_INCOMPLETA", `A nota ainda não pode dar entrada:\n• ${problemas.slice(0, 8).join("\n• ")}${problemas.length > 8 ? `\n• … e mais ${problemas.length - 8}` : ""}`);

  for (const e of entradas) {
    await registrarEntrada(tx, { userId: p.userId, locationId: nota.locationId, origin: nota.supplierName, chave: `nf:${nota.id}:${e.linha.id}`, linhas: e.itens, refType: "NOTA_FISCAL", refId: nota.id, reason: "COMPRA" });
    // Aprende: da próxima vez, o mesmo texto/código/EAN desse fornecedor já vem ligado ao item.
    const cnpj = nota.supplierCnpj ?? "";
    for (const key of chavesDaLinha(e.linha)) {
      await tx.stockInvoiceLink.upsert({ where: { supplierCnpj_key: { supplierCnpj: cnpj, key } }, update: { itemId: e.linha.itemId as string }, create: { supplierCnpj: cnpj, key, itemId: e.linha.itemId as string } });
    }
    if (e.linha.ean && !(await itemPorCodigo(tx, e.linha.ean))) await adicionarCodigo(tx, e.linha.itemId as string, p.userId, e.linha.ean, "EAN");
  }
  await tx.stockInvoice.update({ where: { id: nota.id }, data: { status: "EFETIVADA", effectedById: p.userId, effectedAt: new Date(), divergence: divergencias.length ? divergencias.join("\n") : null } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_NOTA_EFETIVADA", targetType: "StockInvoice", targetId: nota.id, metadata: { linhas: entradas.length, divergencias: divergencias.length } });
  return { linhas: entradas.length, divergencias };
}

export async function cancelarNota(tx: Tx, p: { id: string; userId: string; motivo: string; gestor: boolean }) {
  const nota = await tx.stockInvoice.findUnique({ where: { id: p.id } });
  if (!nota) throw erro("NAO_ENCONTRADA", "Nota não encontrada.");
  if (nota.status === "CANCELADA") throw erro("NOTA_CANCELADA", "Essa nota já foi cancelada.");
  if (p.motivo.trim().length < 3) throw erro("MOTIVO_OBRIGATORIO", "Explique o motivo de cancelar.");
  if (nota.status === "EFETIVADA") {
    if (!p.gestor) throw erro("SO_GESTOR", "Só o Gestor cancela uma nota que já deu entrada (o estoque volta ao que era antes).");
    const movs = await tx.stockMovement.findMany({ where: { refType: "NOTA_FISCAL", refId: nota.id, kind: "ENTRADA", reversedBy: null }, select: { id: true } });
    if (movs.length) await estornarVarios(tx, movs.map((m) => m.id), p.userId, `Nota cancelada: ${p.motivo.trim()}`);
  }
  await tx.stockInvoice.update({ where: { id: nota.id }, data: { status: "CANCELADA", note: [nota.note, `Cancelada: ${p.motivo.trim()}`].filter(Boolean).join("\n"), accessKey: null } });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_NOTA_CANCELADA", targetType: "StockInvoice", targetId: nota.id, metadata: { motivo: p.motivo.trim(), estavaEfetivada: nota.status === "EFETIVADA" } });
}
