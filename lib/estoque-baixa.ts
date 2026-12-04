import { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { erro, estornarVarios, isoDia, dataOperacional, escolherLocal, localPadrao, registrarSaida, type Tx } from "@/lib/estoque-core";
import { lerConfig } from "@/lib/estoque-config";
import { D, type Unidade } from "@/lib/estoque-unidades";

// Baixa diária: no fim do dia cada setor lança, de uma vez, o que saiu sem registro (uso do dia…).
// A tela mostra o que JÁ foi registrado no dia (vendas manuais, consumo de produção) para ninguém baixar duas vezes.
// Cada dia × setor tem um FECHAMENTO: concluída, sem consumo (fechamento de verdade, sem baixa fictícia), em preenchimento, corrigida…

/** Setores cobrados na baixa diária: os locais marcados como setor; se nenhum foi marcado, o local padrão. */
export async function setoresDeFechamento(tx: Tx) {
  const marcados = await tx.stockLocation.findMany({ where: { active: true, isSector: true }, orderBy: { name: "asc" } });
  return marcados.length ? marcados : [await localPadrao(tx)];
}

export async function baixaDoDia(tx: Tx, diaTxt?: string | null, locationId?: string | null) {
  const dia = dataOperacional(diaTxt);
  const movs = await tx.stockMovement.findMany({
    where: { operationalDate: dia, kind: { in: ["SAIDA", "PRODUCAO_CONSUMO"] }, reversedBy: null, ...(locationId ? { locationId } : {}) },
    include: { item: true }, orderBy: { createdAt: "asc" },
  });
  const jaRegistrados = new Map<string, { itemId: string; nome: string; unidade: Unidade; total: Prisma.Decimal; porOrigem: Record<string, Prisma.Decimal> }>();
  for (const m of movs) {
    const origem = m.refType === "BAIXA_DIARIA" ? "BAIXA_DIARIA" : m.kind === "PRODUCAO_CONSUMO" ? "PRODUCAO" : (m.reason ?? "SAIDA");
    const g = jaRegistrados.get(m.itemId) ?? { itemId: m.itemId, nome: m.item.name, unidade: m.item.unit as Unidade, total: D(0), porOrigem: {} };
    g.total = g.total.add(m.quantity.abs());
    g.porOrigem[origem] = (g.porOrigem[origem] ?? D(0)).add(m.quantity.abs());
    jaRegistrados.set(m.itemId, g);
  }
  const jaFeita = movs.some((m) => m.refType === "BAIXA_DIARIA");
  const fechamentos = await tx.stockDailyClosing.findMany({ where: { day: dia, ...(locationId ? { locationId } : {}) } });
  return {
    dia: isoDia(dia), jaFeita, fechamentos: fechamentos.map((f) => ({ locationId: f.locationId, status: f.status, itens: f.itemsCount, nota: f.note })),
    registrados: [...jaRegistrados.values()].map((g) => ({ itemId: g.itemId, nome: g.nome, unidade: g.unidade, total: g.total.toString(), porOrigem: Object.fromEntries(Object.entries(g.porOrigem).map(([k, v]) => [k, v.toString()])), daBaixaDiaria: !!g.porOrigem["BAIXA_DIARIA"] })),
  };
}

async function registrarFechamento(tx: Tx, p: { dia: Date; locationId: string; userId: string; status: string; note?: string | null }) {
  const itens = new Set((await tx.stockMovement.findMany({ where: { refType: "BAIXA_DIARIA", refId: isoDia(p.dia), locationId: p.locationId, kind: "SAIDA", reversedBy: null }, select: { itemId: true } })).map((m) => m.itemId)).size;
  const antes = await tx.stockDailyClosing.findUnique({ where: { day_locationId: { day: p.dia, locationId: p.locationId } } });
  // Fechar de novo um dia que foi reaberto = “corrigida” (fica visível que houve ajuste depois).
  const status = p.status === "CONCLUIDA" && antes && antes.status === "EM_PREENCHIMENTO" && antes.closedAt.getTime() > 0 && antes.note?.startsWith("REABERTO") ? "CORRIGIDA" : p.status;
  return tx.stockDailyClosing.upsert({
    where: { day_locationId: { day: p.dia, locationId: p.locationId } },
    update: { status, itemsCount: itens, note: p.note ?? null, closedById: p.userId, closedAt: new Date() },
    create: { day: p.dia, locationId: p.locationId, status, itemsCount: itens, note: p.note ?? null, closedById: p.userId },
  });
}

/** Confirma várias saídas de uma vez. Item que já teve baixa diária nesse dia/setor é recusado (a menos que se confirme repetir). */
export async function confirmarBaixaDiaria(tx: Tx, p: { userId: string; dia?: string | null; chave?: string | null; permitirRepetir?: boolean; locationId?: string | null; linhas: { itemId: string; quantity: Prisma.Decimal; unit?: Unidade; note?: string | null }[] }) {
  const dia = dataOperacional(p.dia);
  const loc = await escolherLocal(tx, p.locationId);
  if (dia.getTime() > dataOperacional().getTime()) throw erro("DATA_FUTURA", "Não dá pra dar baixa em um dia que ainda não chegou.");
  const fech = await tx.stockDailyClosing.findUnique({ where: { day_locationId: { day: dia, locationId: loc.id } } });
  if (fech?.status === "SEM_MOVIMENTACAO") throw erro("DIA_SEM_CONSUMO", "Esse dia foi fechado como “sem consumo”. Peça pra reabrir se precisar lançar uma baixa.");
  if (!p.permitirRepetir) {
    const ja = await tx.stockMovement.findMany({ where: { refType: "BAIXA_DIARIA", refId: isoDia(dia), locationId: loc.id, itemId: { in: p.linhas.map((l) => l.itemId) }, reversedBy: null, kind: "SAIDA" }, include: { item: true } });
    if (ja.length) throw erro("BAIXA_JA_FEITA", `Já existe baixa diária de ${[...new Set(ja.map((m) => m.item.name))].join(", ")} nesse dia. Para não baixar duas vezes, retire da lista (ou confirme que é outra saída).`);
  }
  const r = await registrarSaida(tx, { userId: p.userId, locationId: loc.id, reason: "USO_DIARIO", operationalDate: isoDia(dia), chave: p.chave, refType: "BAIXA_DIARIA", refId: isoDia(dia), linhas: p.linhas });
  if (!r.repetido) {
    await registrarFechamento(tx, { dia, locationId: loc.id, userId: p.userId, status: "CONCLUIDA" });
    await tx.stockDraft.deleteMany({ where: { kind: "BAIXA_DIARIA", userId: p.userId, scope: `${isoDia(dia)}|${loc.id}` } });
  }
  return r;
}

/** “Sem consumo hoje”: fechamento de verdade, sem criar baixa fictícia. Fica registrado quem fechou e quando. */
export async function marcarSemConsumo(tx: Tx, p: { userId: string; dia?: string | null; locationId?: string | null; nota?: string | null }) {
  const dia = dataOperacional(p.dia);
  const loc = await escolherLocal(tx, p.locationId);
  if (dia.getTime() > dataOperacional().getTime()) throw erro("DATA_FUTURA", "Esse dia ainda não chegou.");
  const feitas = await tx.stockMovement.count({ where: { refType: "BAIXA_DIARIA", refId: isoDia(dia), locationId: loc.id, kind: "SAIDA", reversedBy: null } });
  if (feitas > 0) throw erro("BAIXA_JA_FEITA", "Esse setor já tem baixa nesse dia: não dá pra marcar como sem consumo.");
  const f = await registrarFechamento(tx, { dia, locationId: loc.id, userId: p.userId, status: "SEM_MOVIMENTACAO", note: p.nota?.trim() || null });
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_BAIXA_SEM_CONSUMO", targetType: "StockDailyClosing", targetId: f.id, metadata: { dia: isoDia(dia), local: loc.name } });
  return f;
}

/** Reabrir o dia (autorizado): estorna as baixas diárias daquele dia (e setor) e deixa o fechamento “em preenchimento”. */
export async function reabrirBaixaDiaria(tx: Tx, p: { userId: string; dia: string; motivo: string; locationId?: string | null }) {
  if (p.motivo.trim().length < 3) throw erro("MOTIVO_OBRIGATORIO", "Explique o motivo de reabrir o dia.");
  const dia = dataOperacional(p.dia);
  const movs = await tx.stockMovement.findMany({ where: { refType: "BAIXA_DIARIA", refId: p.dia, kind: "SAIDA", reversedBy: null, ...(p.locationId ? { locationId: p.locationId } : {}) }, select: { id: true, locationId: true } });
  const fechs = await tx.stockDailyClosing.findMany({ where: { day: dia, ...(p.locationId ? { locationId: p.locationId } : {}) } });
  const semConsumo = fechs.filter((f) => f.status === "SEM_MOVIMENTACAO");
  if (!movs.length && !semConsumo.length) throw erro("NADA_A_REABRIR", "Não há baixa diária ativa nesse dia.");
  const out = movs.length ? await estornarVarios(tx, movs.map((m) => m.id), p.userId, p.motivo.trim()) : [];
  const locs = new Set([...movs.map((m) => m.locationId), ...semConsumo.map((f) => f.locationId)]);
  for (const locationId of locs) {
    await tx.stockDailyClosing.updateMany({ where: { day: dia, locationId }, data: { status: "EM_PREENCHIMENTO", note: `REABERTO: ${p.motivo.trim()}`, itemsCount: 0 } });
  }
  await logAudit(tx, { actorId: p.userId, action: "ESTOQUE_BAIXA_REABERTA", targetType: "StockDailyClosing", targetId: p.dia, metadata: { motivo: p.motivo.trim() } });
  return out;
}

// ---------------------------------------------------------------------------
// Painel de fechamento e pendências
// ---------------------------------------------------------------------------

export type StatusFechamento = "CONCLUIDA" | "SEM_MOVIMENTACAO" | "EM_PREENCHIMENTO" | "CORRIGIDA" | "AGUARDANDO_CONFERENCIA" | "PENDENTE" | "ATRASADA" | "NAO_EXIGIDA";

/** Hora (HH:MM) e data atuais no fuso da loja. */
function agoraNaLoja() {
  const f = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  return { dia: f.slice(0, 10), hora: f.slice(11, 16) };
}

export async function painelDeFechamento(tx: Tx, diaTxt?: string | null) {
  const dia = dataOperacional(diaTxt);
  const cfg = await lerConfig(tx);
  const setores = await setoresDeFechamento(tx);
  const fechs = new Map((await tx.stockDailyClosing.findMany({ where: { day: dia } })).map((f) => [f.locationId, f]));
  const agora = agoraNaLoja();
  const exigido = cfg.fechamentoDias.includes(dia.getUTCDay());
  const passou = isoDia(dia) < agora.dia || (isoDia(dia) === agora.dia && agora.hora >= cfg.fechamentoHora);
  const users = new Map((await tx.user.findMany({ where: { id: { in: [...fechs.values()].map((f) => f.closedById) } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  return {
    dia: isoDia(dia), horaLimite: cfg.fechamentoHora, exigido,
    setores: setores.map((s) => {
      const f = fechs.get(s.id);
      const status: StatusFechamento = f ? (f.status as StatusFechamento) : !exigido ? "NAO_EXIGIDA" : passou ? "ATRASADA" : "PENDENTE";
      return { locationId: s.id, nome: s.name, status, itens: f?.itemsCount ?? 0, fechadoPor: f ? users.get(f.closedById) ?? "?" : null, fechadoEm: f?.closedAt.toISOString() ?? null, nota: f?.note ?? null };
    }),
  };
}

/** Dias recentes × setores que ainda não fecharam a baixa (só dias que a loja exige, e hoje só depois do horário-limite). */
export async function pendenciasDeFechamento(tx: Tx, dias = 7) {
  const cfg = await lerConfig(tx);
  const setores = await setoresDeFechamento(tx);
  const agora = agoraNaLoja();
  const hoje = dataOperacional(agora.dia);
  const inicio = new Date(hoje.getTime() - (dias - 1) * 86400000);
  const fechs = await tx.stockDailyClosing.findMany({ where: { day: { gte: inicio, lte: hoje } }, select: { day: true, locationId: true, status: true } });
  const ok = new Set(fechs.filter((f) => ["CONCLUIDA", "SEM_MOVIMENTACAO", "CORRIGIDA", "AGUARDANDO_CONFERENCIA"].includes(f.status)).map((f) => `${isoDia(f.day)}|${f.locationId}`));
  const out: { dia: string; locationId: string; setor: string; atrasada: boolean }[] = [];
  for (let i = 0; i < dias; i++) {
    const d = new Date(hoje.getTime() - i * 86400000);
    const iso = isoDia(d);
    if (!cfg.fechamentoDias.includes(d.getUTCDay())) continue;
    if (iso === agora.dia && agora.hora < cfg.fechamentoHora) continue;
    for (const s of setores) if (!ok.has(`${iso}|${s.id}`)) out.push({ dia: iso, locationId: s.id, setor: s.name, atrasada: iso < agora.dia });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Rascunho (continua de onde parou, mesmo em outro aparelho)
// ---------------------------------------------------------------------------

export async function salvarRascunho(tx: Tx, p: { userId: string; kind: string; scope: string; payload: unknown }) {
  await tx.stockDraft.upsert({ where: { kind_userId_scope: { kind: p.kind, userId: p.userId, scope: p.scope } }, update: { payload: p.payload as never }, create: { kind: p.kind, userId: p.userId, scope: p.scope, payload: p.payload as never } });
}
export async function lerRascunho(tx: Tx, p: { userId: string; kind: string; scope: string }) {
  const r = await tx.stockDraft.findUnique({ where: { kind_userId_scope: { kind: p.kind, userId: p.userId, scope: p.scope } } });
  return r ? { payload: r.payload, atualizadoEm: r.updatedAt.toISOString() } : null;
}
export async function apagarRascunho(tx: Tx, p: { userId: string; kind: string; scope: string }) {
  await tx.stockDraft.deleteMany({ where: { kind: p.kind, userId: p.userId, scope: p.scope } });
}
