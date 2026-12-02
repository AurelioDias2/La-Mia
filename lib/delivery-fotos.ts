import { Prisma, PrismaClient } from "@prisma/client";
import { rotuloMotivo } from "@/lib/comanda-campos";
import { ROTULO_CATEGORIA, TIPOS_ERRO, TIPOS_RECLAMACAO, ehSaidaExcepcional } from "@/lib/delivery-labels";
import { formatBRL } from "@/lib/money";

type Tx = PrismaClient | Prisma.TransactionClient;

export { GRUPOS_FOTO } from "@/lib/delivery-fotos-labels";
import type { GRUPOS_FOTO } from "@/lib/delivery-fotos-labels";
export type GrupoFoto = keyof typeof GRUPOS_FOTO;

const GRUPO_DO_TIPO: Record<string, GrupoFoto> = {
  COMANDA: "ENTREGAS", COMANDA_REENVIO: "ERROS", RECLAMACAO: "RECLAMACOES", RETORNO: "OCORRENCIAS", TAXA_EXTRA: "OCORRENCIAS",
  CAIXA_ABERTURA: "CAIXA", CAIXA_MOVIMENTO: "CAIXA", CAIXA_FECHAMENTO: "CAIXA", RELATORIO_SITE: "SITE", EXTRATO_MAQUININHA: "MAQUININHA", PAGAMENTO_MOTOBOY: "PAGAMENTOS",
};

export type FotoItem = {
  id: string;
  kind: string;
  grupo: GrupoFoto;
  quando: Date;
  enviadoPor: string;
  titulo: string;
  detalhe: string | null;
  valorCents: number | null;
  motoboy: string | null;
  flags: { texto: string; grave: boolean }[];
  atencao: boolean; // tem algum alerta grave
  erro: boolean; // é pedido errado
  cancelado: boolean; // cancelado/estornado
  repetida: number; // quantas vezes a MESMA imagem foi usada
};

const nomeMoto = (m: { fullName: string; nickname: string | null } | null | undefined) => (m ? m.nickname || m.fullName : null);
// Maranhão: UTC-3 o ano todo. Datas da loja → limites em UTC.
const inicioDoDia = (iso: string) => new Date(`${iso}T03:00:00.000Z`);
const motoSel = { select: { fullName: true, nickname: true } } as const;

/**
 * Todas as fotos do período (a partir do que foi lançado) com o que a pessoa digitou e os ALERTAS que pedem atenção:
 * conferência pendente, valor fora do padrão da tabela, foto repetida em vários lançamentos, saída que não é troco,
 * divergências de caixa/fechamento, cancelados e fotos enviadas sem lançamento. Sem IA: são regras sobre o que foi digitado.
 */
export async function listarFotos(tx: Tx, p: { de: string; ate: string; limite?: number }) {
  const evs = await tx.evidence.findMany({
    where: { createdAt: { gte: inicioDoDia(p.de), lt: new Date(inicioDoDia(p.ate).getTime() + 86400000) } },
    orderBy: { createdAt: "desc" },
    take: p.limite ?? 400,
    select: {
      id: true, kind: true, sha256: true, uploadedById: true, createdAt: true,
      openingShift: { select: { openingCashCents: true, expectedOpeningCents: true, openingDivergenceNote: true } },
      cashMovement: { select: { kind: true, category: true, amountCents: true, party: true, reason: true, status: true, reversalReason: true } },
      cashClosing: { select: { countedCents: true, expectedCents: true, divergenceCents: true, divergenceReason: true, reopenedAt: true } },
      deliveryOrder: { select: { source: true, orderNumber: true, customerName: true, neighborhoodRaw: true, ifoodFeeCents: true, internalFeeCents: true, feeProvisional: true, reviewStatus: true, reviewReasons: true, status: true, cancelReason: true, alreadyInOwnSite: true, motoboy: motoSel } },
      wrongOrder: { select: { errorType: true, description: true, totalCents: true, status: true, cancelReason: true, reviewStatus: true, reviewReasons: true, originalOrderNumber: true, customerName: true, sector: true, involvedName: true, motoboy: motoSel } },
      motoboyReturn: { select: { amountCents: true, description: true, status: true, orderNumber: true, motoboy: motoSel } },
      extraFee: { select: { registeredCents: true, requestedCents: true, description: true, status: true, reviewStatus: true, reviewReasons: true, orderRef: true, motoboy: motoSel } },
      complaint: { select: { type: true, description: true, customerName: true, orderNumber: true, resolution: true, customerMood: true, resolutionNote: true, status: true } },
      closingSiteReport: { select: { siteCount: true, siteFeesCents: true, divergenceCents: true, divergenceReason: true, status: true, motoboy: motoSel } },
      closingCardReport: { select: { cardTotalCents: true, divergenceCents: true, divergenceReason: true, status: true, motoboy: motoSel } },
      motoboyPayment: { select: { kind: true, method: true, amountCents: true, status: true, reversalReason: true, motoboy: motoSel } },
    },
  });

  // Mesma imagem usada em mais de um lançamento (qualquer data).
  const hashes = Array.from(new Set(evs.map((e) => e.sha256)));
  const rep = await tx.evidence.groupBy({ by: ["sha256"], where: { sha256: { in: hashes } }, _count: true });
  const usos = new Map(rep.map((r) => [r.sha256, r._count]));

  const users = await tx.user.findMany({ where: { id: { in: Array.from(new Set(evs.map((e) => e.uploadedById))) } }, select: { id: true, username: true, employee: { select: { fullName: true } } } });
  const quem = new Map(users.map((u) => [u.id, u.employee?.fullName ?? u.username]));
  const trintaMin = Date.now() - 30 * 60000;

  const itens: FotoItem[] = evs.map((e) => {
    const flags: FotoItem["flags"] = [];
    const grave = (texto: string) => flags.push({ texto, grave: true });
    const info = (texto: string) => flags.push({ texto, grave: false });
    let titulo = e.kind;
    let detalhe: string | null = null;
    let valorCents: number | null = null;
    let motoboy: string | null = null;
    let erro = false;
    let cancelado = false;
    const motivos = (r: string[]) => r.forEach((m) => grave(rotuloMotivo(m)));

    if (e.deliveryOrder) {
      const o = e.deliveryOrder;
      titulo = `Entrega ${o.source === "IFOOD" ? "iFood" : "manual"}${o.orderNumber ? ` #${o.orderNumber}` : ""} · ${o.customerName ?? "sem nome"}`;
      detalhe = `${o.neighborhoodRaw ?? "sem bairro"} · valor da entrega (pago ao motoboy) ${o.internalFeeCents != null ? formatBRL(o.internalFeeCents) : "—"}${o.feeProvisional ? "*" : ""}${o.ifoodFeeCents != null ? ` · foto do iFood ${formatBRL(o.ifoodFeeCents)}` : ""}`;
      valorCents = o.internalFeeCents ?? o.ifoodFeeCents;
      motoboy = nomeMoto(o.motoboy);
      if (o.status === "CANCELADO") { cancelado = true; info(`Cancelado: ${o.cancelReason ?? ""}`); }
      if (o.status === "ATIVO" && o.reviewStatus === "PENDENTE") motivos(o.reviewReasons);
      if (o.alreadyInOwnSite) grave("Marcada como já contada no relatório do site próprio (risco de contar em dobro)");
    } else if (e.wrongOrder) {
      const o = e.wrongOrder;
      erro = true;
      titulo = `Pedido errado${o.originalOrderNumber ? ` #${o.originalOrderNumber}` : ""} · ${o.customerName ?? "sem nome"}`;
      detalhe = `${(TIPOS_ERRO as Record<string, string>)[o.errorType] ?? o.errorType}: ${o.description}${o.sector ? ` · setor ${o.sector}` : ""}${o.involvedName ? ` · envolvido ${o.involvedName}` : ""}`;
      valorCents = o.totalCents;
      motoboy = nomeMoto(o.motoboy);
      info(`Prejuízo estimado ${formatBRL(o.totalCents)}`);
      if (o.status === "CANCELADO") { cancelado = true; info(`Cancelado: ${o.cancelReason ?? ""}`); }
      if (o.status === "ATIVO" && o.reviewStatus === "PENDENTE") motivos(o.reviewReasons);
    } else if (e.complaint) {
      const c = e.complaint;
      erro = false;
      titulo = `Reclamação${c.customerName ? ` de ${c.customerName}` : ""}${c.orderNumber ? ` · pedido #${c.orderNumber}` : ""} (print da conversa)`;
      detalhe = `${(TIPOS_RECLAMACAO as Record<string, string>)[c.type] ?? c.type}: ${c.description}`;
      if (c.status === "CANCELADO") { cancelado = true; info("Cancelada"); }
      else if (!c.resolution || !c.customerMood) grave("Reclamação ainda sem resposta do fim do dia");
      else {
        if (c.resolution === "NAO_SOLUCIONADO") grave(`Não solucionada${c.resolutionNote ? ` — ${c.resolutionNote}` : ""}`);
        if (c.customerMood === "CHATEADO") grave(`Cliente ficou chateado${c.resolutionNote ? ` — ${c.resolutionNote}` : ""}`);
        if (c.resolution === "SOLUCIONADO" && c.customerMood === "TRANQUILO") info("Solucionada, cliente tranquilo");
      }
    } else if (e.motoboyReturn) {
      const o = e.motoboyReturn;
      titulo = `Retorno${o.orderNumber ? ` do pedido #${o.orderNumber}` : ""}`;
      detalhe = o.description; valorCents = o.amountCents; motoboy = nomeMoto(o.motoboy);
      if (o.status === "CANCELADO") { cancelado = true; info("Cancelado"); }
    } else if (e.extraFee) {
      const o = e.extraFee;
      titulo = `Taxa extra${o.orderRef ? ` (${o.orderRef})` : ""}`;
      detalhe = `${o.description} · pedido ${formatBRL(o.requestedCents)} · registrado ${formatBRL(o.registeredCents)}`; valorCents = o.registeredCents; motoboy = nomeMoto(o.motoboy);
      if (o.status === "CANCELADO") { cancelado = true; info("Cancelado"); }
      if (o.status === "ATIVO" && o.reviewStatus === "PENDENTE") motivos(o.reviewReasons);
    } else if (e.cashMovement) {
      const m = e.cashMovement;
      titulo = `${m.kind === "SAIDA" ? "Saída" : "Entrada"} de caixa · ${ROTULO_CATEGORIA[m.category] ?? m.category}`;
      detalhe = `${m.kind === "SAIDA" ? "Recebeu" : "Origem"}: ${m.party} — ${m.reason}`; valorCents = m.amountCents;
      if (m.status === "ESTORNADO") { cancelado = true; info(`Estornado: ${m.reversalReason ?? ""}`); }
      else if (ehSaidaExcepcional(m)) grave("Saída que não é troco (exceção)");
    } else if (e.cashClosing) {
      const c = e.cashClosing;
      titulo = "Fechamento do caixa";
      detalhe = `Esperado ${formatBRL(c.expectedCents)} · contado ${formatBRL(c.countedCents)}`; valorCents = c.countedCents;
      if (c.divergenceCents !== 0) grave(`Divergência no caixa: ${formatBRL(c.divergenceCents)}${c.divergenceReason ? ` — ${c.divergenceReason}` : ""}`);
      if (c.reopenedAt) info("Esse fechamento foi reaberto depois");
    } else if (e.openingShift) {
      const s = e.openingShift;
      titulo = "Abertura do caixa";
      detalhe = `Caixa inicial ${formatBRL(s.openingCashCents)}${s.expectedOpeningCents != null ? ` (último fechamento: ${formatBRL(s.expectedOpeningCents)})` : ""}`; valorCents = s.openingCashCents;
      if (s.expectedOpeningCents != null && s.expectedOpeningCents !== s.openingCashCents) grave(`Abertura diferente do último fechamento${s.openingDivergenceNote ? ` — ${s.openingDivergenceNote}` : ""}`);
    } else if (e.closingSiteReport) {
      const c = e.closingSiteReport;
      titulo = "Relatório do site próprio (fechamento do motoboy)";
      detalhe = `${c.siteCount} entrega(s) · ${formatBRL(c.siteFeesCents)}`; valorCents = c.siteFeesCents; motoboy = nomeMoto(c.motoboy);
      if (c.status === "ANULADO") { cancelado = true; info("Fechamento anulado"); }
      if (c.divergenceCents !== 0) grave(`Fechamento com divergência de ${formatBRL(c.divergenceCents)}${c.divergenceReason ? ` — ${c.divergenceReason}` : ""}`);
    } else if (e.closingCardReport) {
      const c = e.closingCardReport;
      titulo = "Extrato da maquininha (fechamento do motoboy)";
      detalhe = `Passado no cartão: ${formatBRL(c.cardTotalCents)}`; valorCents = c.cardTotalCents; motoboy = nomeMoto(c.motoboy);
      if (c.status === "ANULADO") { cancelado = true; info("Fechamento anulado"); }
    } else if (e.motoboyPayment) {
      const x = e.motoboyPayment;
      titulo = `${x.kind === "PAGAMENTO" ? "Pagamento" : "Adiantamento"} · ${x.method === "PIX" ? "Pix" : "dinheiro"}`;
      valorCents = x.amountCents; motoboy = nomeMoto(x.motoboy);
      if (x.status === "ESTORNADO") { cancelado = true; info(`Estornado: ${x.reversalReason ?? ""}`); }
    } else if (e.createdAt.getTime() < trintaMin) {
      grave("Foto enviada, mas nenhum lançamento foi salvo com ela");
    } else {
      info("Foto recém-enviada (lançamento ainda em andamento)");
    }

    const n = usos.get(e.sha256) ?? 1;
    if (n > 1) grave(`Mesma foto usada em ${n} lançamentos`);

    return {
      id: e.id, kind: e.kind, grupo: GRUPO_DO_TIPO[e.kind] ?? "ENTREGAS", quando: e.createdAt, enviadoPor: quem.get(e.uploadedById) ?? "—", titulo, detalhe, valorCents, motoboy,
      flags, atencao: flags.some((f) => f.grave), erro, cancelado, repetida: n,
    };
  });

  return {
    de: p.de, ate: p.ate, itens,
    resumo: { total: itens.length, atencao: itens.filter((i) => i.atencao).length, erros: itens.filter((i) => i.erro).length, cancelados: itens.filter((i) => i.cancelado).length },
  };
}
