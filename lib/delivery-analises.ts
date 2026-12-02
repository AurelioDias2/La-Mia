import { Prisma, PrismaClient } from "@prisma/client";

type Tx = PrismaClient | Prisma.TransactionClient;

export type LinhaMotoboy = {
  motoboyId: string;
  nome: string;
  dias: number;
  ifood: number;
  manuais: number;
  sitePropriaCents: number; // relatório do site próprio, digitado no fechamento do motoboy
  sitePropriaQtd: number;
  taxasInternasCents: number; // o que a loja paga pelas entregas (tabela + valores manuais)
  taxasManuaisCents: number; // parte acima que NÃO veio da tabela (a avaliar)
  taxasManuaisQtd: number;
  reentregaCents: number;
  retornoCents: number;
  extrasCents: number;
  totalCents: number; // site próprio + taxas internas + reentrega + retorno + extras
  diferencaIfoodCents: number; // (taxa do iFood − taxa interna): só pra análise, NÃO é lucro automático
};

export type TaxaManual = {
  id: string;
  data: string;
  motoboyId: string;
  motoboyNome: string;
  origem: "IFOOD" | "MANUAL";
  numero: string | null;
  bairro: string | null;
  valorCents: number | null;
  ifoodCents: number | null;
  tabelaCents: number | null; // taxa da tabela hoje, se o bairro já existe
  evidenceId: string;
  reviewStatus: string;
  motivos: string[];
};

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Quando o valor pago NÃO veio direto da tabela oficial: bairro fora da tabela ou valor diferente do da tabela. */
export function ehTaxaManual(o: { feeProvisional: boolean; reviewReasons: string[]; source: string; neighborhoodId: string | null }) {
  return o.feeProvisional || o.reviewReasons.includes("TAXA_DIFERENTE_DA_TABELA") || (o.source === "MANUAL" && !o.neighborhoodId);
}

/** Resumo por motoboy no período (datas inclusivas) + lista das taxas manuais pra Direção avaliar. Só conta o que está ativo. */
export async function analisarPeriodo(tx: Tx, de: Date, ate: Date) {
  const shifts = await tx.deliveryShift.findMany({ where: { businessDate: { gte: de, lte: ate } }, select: { id: true, businessDate: true } });
  const dataDoShift = new Map(shifts.map((s) => [s.id, s.businessDate]));
  const ids = shifts.map((s) => s.id);
  const where = { shiftId: { in: ids }, status: "ATIVO" as const };

  const [pedidos, incidentes, retornos, extras, motoboys, fechamentos] = await Promise.all([
    tx.deliveryOrder.findMany({ where, include: { neighborhood: { select: { internalFeeCents: true } } } }),
    tx.wrongOrderIncident.findMany({ where }),
    tx.motoboyReturn.findMany({ where }),
    tx.extraFee.findMany({ where }),
    tx.motoboy.findMany({ select: { id: true, fullName: true, nickname: true } }),
    tx.motoboyClosing.findMany({ where: { shiftId: { in: ids }, status: "ATIVO" } }),
  ]);
  const nome = new Map(motoboys.map((m) => [m.id, m.nickname || m.fullName]));

  const linhas = new Map<string, LinhaMotoboy>();
  const dias = new Map<string, Set<string>>();
  const linha = (id: string) => {
    let l = linhas.get(id);
    if (!l) {
      l = { motoboyId: id, nome: nome.get(id) ?? "—", dias: 0, ifood: 0, manuais: 0, sitePropriaCents: 0, sitePropriaQtd: 0, taxasInternasCents: 0, taxasManuaisCents: 0, taxasManuaisQtd: 0, reentregaCents: 0, retornoCents: 0, extrasCents: 0, totalCents: 0, diferencaIfoodCents: 0 };
      linhas.set(id, l);
      dias.set(id, new Set());
    }
    return l;
  };

  const taxasManuais: TaxaManual[] = [];
  for (const o of pedidos) {
    const l = linha(o.motoboyId);
    dias.get(o.motoboyId)!.add(o.shiftId);
    if (o.source === "IFOOD") l.ifood++;
    else l.manuais++;
    // Entrega manual já contabilizada no site próprio não soma de novo no pagamento.
    const soma = o.alreadyInOwnSite ? 0 : (o.internalFeeCents ?? 0);
    l.taxasInternasCents += soma;
    if (o.ifoodFeeCents != null && o.internalFeeCents != null) l.diferencaIfoodCents += o.ifoodFeeCents - o.internalFeeCents;
    if (ehTaxaManual(o)) {
      l.taxasManuaisQtd++;
      l.taxasManuaisCents += soma;
      taxasManuais.push({
        id: o.id, data: iso(dataDoShift.get(o.shiftId)!), motoboyId: o.motoboyId, motoboyNome: nome.get(o.motoboyId) ?? "—", origem: o.source,
        numero: o.orderNumber, bairro: o.neighborhoodRaw, valorCents: o.internalFeeCents, ifoodCents: o.ifoodFeeCents,
        tabelaCents: o.neighborhood?.internalFeeCents ?? null, evidenceId: o.evidenceId, reviewStatus: o.reviewStatus, motivos: o.reviewReasons,
      });
    }
  }
  for (const i of incidentes) {
    linha(i.motoboyId).reentregaCents += i.reentregaFeeCents;
    if (i.returnFeeCents > 0) linha(i.returnMotoboyId ?? i.motoboyId).retornoCents += i.returnFeeCents;
  }
  for (const r of retornos) linha(r.motoboyId).retornoCents += r.amountCents;
  for (const e of extras) linha(e.motoboyId).extrasCents += e.registeredCents;
  for (const c of fechamentos) {
    const l = linha(c.motoboyId);
    l.sitePropriaCents += c.siteFeesCents;
    l.sitePropriaQtd += c.siteCount;
    dias.get(c.motoboyId)!.add(c.shiftId);
  }

  for (const [id, l] of linhas) {
    l.dias = dias.get(id)!.size;
    l.totalCents = l.sitePropriaCents + l.taxasInternasCents + l.reentregaCents + l.retornoCents + l.extrasCents;
  }
  const lista = Array.from(linhas.values()).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const soma = (f: (l: LinhaMotoboy) => number) => lista.reduce((a, l) => a + f(l), 0);
  taxasManuais.sort((a, b) => a.data.localeCompare(b.data) || a.motoboyNome.localeCompare(b.motoboyNome, "pt-BR"));

  return {
    de: iso(de), ate: iso(ate), expedientes: shifts.length, motoboys: lista, taxasManuais,
    totais: {
      sitePropriaCents: soma((l) => l.sitePropriaCents), taxasInternasCents: soma((l) => l.taxasInternasCents), taxasManuaisCents: soma((l) => l.taxasManuaisCents), taxasManuaisQtd: soma((l) => l.taxasManuaisQtd),
      reentregaCents: soma((l) => l.reentregaCents), retornoCents: soma((l) => l.retornoCents), extrasCents: soma((l) => l.extrasCents), totalCents: soma((l) => l.totalCents),
      diferencaIfoodCents: soma((l) => l.diferencaIfoodCents),
    },
  };
}
