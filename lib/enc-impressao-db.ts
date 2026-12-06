import { createHash } from "crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { dataDoExpediente } from "@/lib/delivery-date";
import { configDeRegras, RegraEncomendaError } from "@/lib/enc-catalogo-db";
import { comandaLinhas, ROTULO_FORMA, ROTULO_STATUS, type ComandaDados, type Linha } from "@/lib/enc-impressao";
import { evento, incluirTudo, montarView, nomesDeUsuarios, paraMensagem, type PedidoCompleto } from "@/lib/enc-pedidos";
import { dataDeIso, telefoneBonito } from "@/lib/enc-tempo";

type Tx = PrismaClient | Prisma.TransactionClient;

export type StatusImpressao = "NAO_IMPRESSA" | "IMPRESSA" | "ALTERADA" | "FALHA";
export type RegistroImpressao = { status: string; contentHash: string; createdAt: Date; userName: string; mode: string; error: string | null };
export type ResumoImpressao = { status: StatusImpressao; ultima: { em: string; por: string; modo: string; erro: string | null } | null; vezes: number };

export const hashLinhas = (l: Linha[]) => createHash("sha256").update(JSON.stringify(l)).digest("hex").slice(0, 32);

/** Situação da comanda: compara a última tentativa com o conteúdo ATUAL da encomenda. */
export function statusImpressao(registros: RegistroImpressao[], hashAtual: string): ResumoImpressao {
  const r = [...registros].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const u = r[0];
  const vezes = r.filter((x) => x.status === "ENVIADA").length;
  if (!u) return { status: "NAO_IMPRESSA", ultima: null, vezes: 0 };
  const ultima = { em: u.createdAt.toISOString(), por: u.userName, modo: u.mode, erro: u.error };
  if (u.status !== "ENVIADA") return { status: "FALHA", ultima, vezes };
  return { status: u.contentHash === hashAtual ? "IMPRESSA" : "ALTERADA", ultima, vezes };
}

export function dadosDaComanda(o: PedidoCompleto, view: ReturnType<typeof montarView>): ComandaDados {
  const msg = paraMensagem(view);
  const formas = [...new Set(o.payments.filter((p) => p.state === "CONFIRMADO" && !p.isRefund).map((p) => ROTULO_FORMA[p.method] ?? p.method))];
  return {
    number: view.number, customerName: view.customerName, phone: view.phone ? telefoneBonito(view.phone) : null, pickupDate: view.pickupDate, pickupMin: view.pickupMin,
    modality: view.modality, items: msg.items, notes: view.notes, packaging: view.packaging, keyword: view.keyword, specialType: view.specialType,
    totalCents: view.totalCents, pagoCents: view.fin.confirmadoCents, saldoCents: view.fin.saldoCents, statusRotulo: ROTULO_STATUS[view.serviceStatus] ?? view.serviceStatus, formasPagamento: formas,
  };
}

export type ComandaPronta = { id: string; number: number; customerName: string | null; pickupDate: string | null; pickupMin: number | null; serviceStatus: string; totalCents: number; linhas: Linha[]; hash: string; impressao: ResumoImpressao };

/** Carrega as encomendas e monta a comanda + situação de impressão de cada uma (na ordem do horário de retirada). */
export async function comandasDe(tx: Tx, ids: string[]): Promise<ComandaPronta[]> {
  if (ids.length === 0) return [];
  const os = await tx.customOrder.findMany({ where: { id: { in: ids } }, include: { ...incluirTudo, prints: { orderBy: { createdAt: "desc" } } }, orderBy: [{ pickupDate: "asc" }, { pickupMin: "asc" }, { number: "asc" }] });
  const cfg = await configDeRegras(tx);
  const hoje = dataDoExpediente();
  const nomes = await nomesDeUsuarios(tx, os.flatMap((o) => [o.attendantId, o.createdById, o.confirmedById]));
  return os.map((o) => {
    const view = montarView(o, cfg, hoje, nomes);
    const linhas = comandaLinhas(dadosDaComanda(o, view));
    const hash = hashLinhas(linhas);
    return {
      id: o.id, number: o.number, customerName: o.customerName, pickupDate: view.pickupDate, pickupMin: o.pickupMin, serviceStatus: o.serviceStatus, totalCents: o.totalCents,
      linhas, hash, impressao: statusImpressao(o.prints, hash),
    };
  });
}

/** Comandas de uma data (sem canceladas), ordenadas por horário. */
export async function comandasDoDia(tx: Tx, dataIso: string): Promise<ComandaPronta[]> {
  const os = await tx.customOrder.findMany({ where: { pickupDate: dataDeIso(dataIso), serviceStatus: { not: "CANCELADA" } }, select: { id: true } });
  return comandasDe(tx, os.map((o) => o.id));
}

/** Situação de impressão de várias encomendas (para os selos das listas). */
export async function resumoImpressaoDe(tx: Tx, ids: string[]): Promise<Record<string, ResumoImpressao>> {
  const out: Record<string, ResumoImpressao> = {};
  for (let i = 0; i < ids.length; i += 200) for (const c of await comandasDe(tx, ids.slice(i, i + 200))) out[c.id] = c.impressao;
  return out;
}

export type RegistroNovo = { orderId: string; hash: string; status: "ENVIADA" | "FALHA"; error?: string | null; mode: "QZ" | "NAVEGADOR" };

/** Grava o resultado de cada tentativa. "ENVIADA" = o computador enviou à impressora; só o papel prova que saiu. */
export async function registrarImpressoes(tx: Tx, p: { userId: string; userName: string; itens: RegistroNovo[]; batchId?: string | null }) {
  const existentes = new Set((await tx.customOrder.findMany({ where: { id: { in: p.itens.map((i) => i.orderId) } }, select: { id: true } })).map((o) => o.id));
  let gravados = 0;
  for (const i of p.itens) {
    if (!existentes.has(i.orderId)) continue;
    await tx.orderPrint.create({ data: { orderId: i.orderId, contentHash: i.hash, status: i.status, error: i.error?.slice(0, 300) ?? null, mode: i.mode, userId: p.userId, userName: p.userName || "—", batchId: p.batchId ?? null } });
    await evento(tx, i.orderId, i.status === "ENVIADA" ? "COMANDA_IMPRESSA" : "COMANDA_FALHA_IMPRESSAO", p.userId, { after: { modo: i.mode, lote: p.batchId ?? null, erro: i.error ?? null } });
    gravados++;
  }
  return { gravados };
}

export async function historicoDeImpressao(tx: Tx, orderId: string) {
  const r = await tx.orderPrint.findMany({ where: { orderId }, orderBy: { createdAt: "desc" }, take: 30 });
  return r.map((x) => ({ id: x.id, status: x.status, modo: x.mode, erro: x.error, por: x.userName, em: x.createdAt.toISOString() }));
}

// ---------------------------------------------------------------- impressora (configuração única da loja)

export type ConfigImpressora = { printerName: string | null; connection: "USB" | "ETHERNET"; paperWidthMm: number; autoCut: boolean; autoPrintOnCreate: boolean };

export async function lerImpressora(tx: Tx): Promise<ConfigImpressora> {
  const c = await tx.orderPrinterConfig.findUnique({ where: { id: 1 } });
  return { printerName: c?.printerName ?? null, connection: c?.connection === "ETHERNET" ? "ETHERNET" : "USB", paperWidthMm: c?.paperWidthMm ?? 80, autoCut: c?.autoCut ?? true, autoPrintOnCreate: c?.autoPrintOnCreate ?? false };
}

export async function salvarImpressora(tx: Tx, c: ConfigImpressora) {
  if (![58, 80].includes(c.paperWidthMm)) throw new RegraEncomendaError("PAPEL", "A largura do papel deve ser 58 ou 80 mm.");
  const data = { printerName: c.printerName?.trim() || null, connection: c.connection, paperWidthMm: c.paperWidthMm, autoCut: c.autoCut, autoPrintOnCreate: c.autoPrintOnCreate };
  await tx.orderPrinterConfig.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  return lerImpressora(tx);
}
