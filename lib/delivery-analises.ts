import { Prisma, PrismaClient } from "@prisma/client";
import { formatBRL } from "@/lib/money";
import { TIPOS_ERRO } from "@/lib/delivery-labels";
import { ajudaDoDia } from "@/lib/delivery-regras";

type Tx = PrismaClient | Prisma.TransactionClient;

export type LinhaMotoboy = {
  motoboyId: string;
  nome: string;
  dias: number;
  ifood: number;
  manuais: number;
  sitePropriaCents: number; // relatório do site próprio, digitado no fechamento do motoboy
  sitePropriaQtd: number;
  cartaoCents: number; // extrato da maquininha lançado nos fechamentos (informativo: não entra no pagamento)
  taxasInternasCents: number; // o que a loja paga pelas entregas (tabela + valores manuais)
  taxasManuaisCents: number; // parte acima que NÃO veio da tabela (a avaliar)
  taxasManuaisQtd: number;
  reentregaCents: number;
  retornoCents: number;
  extrasCents: number;
  ajudaCombustivelCents: number; // ajuda de combustível dos dias trabalhados (fechados ou ainda abertos)
  ajusteAdmCents: number; // diferença que a Administração colocou no total de algum dia (pode ser negativa)
  totalCents: number; // site próprio + taxas internas + reentrega + retorno + extras + ajuda de combustível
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
      l = { motoboyId: id, nome: nome.get(id) ?? "—", dias: 0, ifood: 0, manuais: 0, sitePropriaCents: 0, sitePropriaQtd: 0, cartaoCents: 0, taxasInternasCents: 0, taxasManuaisCents: 0, taxasManuaisQtd: 0, reentregaCents: 0, retornoCents: 0, extrasCents: 0, ajudaCombustivelCents: 0, ajusteAdmCents: 0, totalCents: 0, diferencaIfoodCents: 0 };
      linhas.set(id, l);
      dias.set(id, new Set());
    }
    return l;
  };

  const taxasManuais: TaxaManual[] = [];
  const porDiaMap = new Map<string, number>(); // shiftId → total do dia (mesma conta do total por motoboy)
  const somaDia = (shiftId: string, c: number) => porDiaMap.set(shiftId, (porDiaMap.get(shiftId) ?? 0) + c);
  for (const o of pedidos) {
    const l = linha(o.motoboyId);
    dias.get(o.motoboyId)!.add(o.shiftId);
    if (o.source === "IFOOD") l.ifood++;
    else l.manuais++;
    // Entrega manual já contabilizada no site próprio não soma de novo no pagamento.
    const soma = o.alreadyInOwnSite ? 0 : (o.internalFeeCents ?? 0);
    l.taxasInternasCents += soma;
    somaDia(o.shiftId, soma);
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
    somaDia(i.shiftId, i.reentregaFeeCents + i.returnFeeCents);
    if (i.returnFeeCents > 0) linha(i.returnMotoboyId ?? i.motoboyId).retornoCents += i.returnFeeCents;
  }
  for (const r of retornos) { linha(r.motoboyId).retornoCents += r.amountCents; somaDia(r.shiftId, r.amountCents); }
  for (const e of extras) { linha(e.motoboyId).extrasCents += e.registeredCents; somaDia(e.shiftId, e.registeredCents); }
  // Dia trabalhado e ainda sem fechamento ativo: a ajuda de combustível já conta (mesma regra do relatório do motoboy).
  const trabalhados = new Set<string>();
  for (const o of pedidos) trabalhados.add(`${o.shiftId}|${o.motoboyId}`);
  for (const i of incidentes) { trabalhados.add(`${i.shiftId}|${i.motoboyId}`); if (i.returnMotoboyId) trabalhados.add(`${i.shiftId}|${i.returnMotoboyId}`); }
  for (const r of retornos) trabalhados.add(`${r.shiftId}|${r.motoboyId}`);
  for (const e of extras) trabalhados.add(`${e.shiftId}|${e.motoboyId}`);
  const fechados = new Set(fechamentos.map((c) => `${c.shiftId}|${c.motoboyId}`));
  for (const chave of trabalhados) {
    if (fechados.has(chave)) continue;
    const [shiftId, motoboyId] = chave.split("|");
    const ajuda = ajudaDoDia(true);
    linha(motoboyId).ajudaCombustivelCents += ajuda;
    somaDia(shiftId, ajuda);
    dias.get(motoboyId)!.add(shiftId);
  }
  for (const c of fechamentos) {
    const l = linha(c.motoboyId);
    l.sitePropriaCents += c.siteFeesCents;
    l.sitePropriaQtd += c.siteCount;
    l.cartaoCents += c.cardTotalCents;
    l.ajudaCombustivelCents += c.fuelAidCents;
    somaDia(c.shiftId, c.siteFeesCents + c.fuelAidCents);
    dias.get(c.motoboyId)!.add(c.shiftId);
  }

  // Ajustes de total feitos pela Administração: somam no motoboy e no dia (nada do cálculo acima é alterado).
  const ajustes = await tx.motoboyDayAdjustment.findMany({ where: { shiftId: { in: ids } } });
  for (const a of ajustes) {
    linha(a.motoboyId).ajusteAdmCents += a.deltaCents;
    dias.get(a.motoboyId)!.add(a.shiftId);
    somaDia(a.shiftId, a.deltaCents);
  }

  for (const [id, l] of linhas) {
    l.dias = dias.get(id)!.size;
    l.totalCents = l.sitePropriaCents + l.taxasInternasCents + l.reentregaCents + l.retornoCents + l.extrasCents + l.ajudaCombustivelCents + l.ajusteAdmCents;
  }
  const lista = Array.from(linhas.values()).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const soma = (f: (l: LinhaMotoboy) => number) => lista.reduce((a, l) => a + f(l), 0);
  taxasManuais.sort((a, b) => a.data.localeCompare(b.data) || a.motoboyNome.localeCompare(b.motoboyNome, "pt-BR"));

  return {
    de: iso(de), ate: iso(ate), expedientes: shifts.length, motoboys: lista, taxasManuais,
    porDia: shifts.map((sh) => ({ data: iso(sh.businessDate), totalCents: porDiaMap.get(sh.id) ?? 0 })).sort((a, b) => a.data.localeCompare(b.data)),
    totais: {
      sitePropriaCents: soma((l) => l.sitePropriaCents), cartaoCents: soma((l) => l.cartaoCents), taxasInternasCents: soma((l) => l.taxasInternasCents), taxasManuaisCents: soma((l) => l.taxasManuaisCents), taxasManuaisQtd: soma((l) => l.taxasManuaisQtd),
      reentregaCents: soma((l) => l.reentregaCents), retornoCents: soma((l) => l.retornoCents), extrasCents: soma((l) => l.extrasCents), ajudaCombustivelCents: soma((l) => l.ajudaCombustivelCents), ajusteAdmCents: soma((l) => l.ajusteAdmCents), totalCents: soma((l) => l.totalCents),
      diferencaIfoodCents: soma((l) => l.diferencaIfoodCents),
    },
  };
}

export type ErroLinha = {
  id: string;
  data: string;
  origem: string;
  numero: string | null;
  cliente: string | null;
  tipoErro: string;
  descricao: string;
  setor: string | null;
  envolvido: string | null;
  responsabilidade: string;
  motoboyReenvio: string; // recebe a taxa da reentrega
  motoboyReenvioId: string;
  motoboyRetornoId: string | null; // quem voltou com o pedido (taxa de retorno), se houve
  motoboyOriginal: string | null; // levou o pedido errado na 1ª vez (só registro)
  produtos: string[];
  produtosCents: number;
  reentregaCents: number;
  retornoCents: number;
  outrasCents: number;
  prejuizoCents: number;
  evidenceId: string;
};

/**
 * Pedidos errados/reenvios do período: quanto custaram (prejuízo = cookies afetados no preço da comanda
 * + taxa de reentrega + retorno + outras despesas), por tipo de erro, por setor e quem recebeu a taxa.
 * Só ocorrências ATIVAS. O valor dos cookies é indicador gerencial — nunca vai pro pagamento do motoboy.
 */
export async function analisarErros(tx: Tx, de: Date, ate: Date) {
  const shifts = await tx.deliveryShift.findMany({ where: { businessDate: { gte: de, lte: ate } }, select: { id: true, businessDate: true } });
  const dataDoShift = new Map(shifts.map((s) => [s.id, s.businessDate]));
  const ids = shifts.map((s) => s.id);
  const [incs, motoboys, entregas] = await Promise.all([
    tx.wrongOrderIncident.findMany({ where: { shiftId: { in: ids }, status: "ATIVO" }, include: { products: true }, orderBy: { createdAt: "asc" } }),
    tx.motoboy.findMany({ select: { id: true, fullName: true, nickname: true } }),
    tx.deliveryOrder.count({ where: { shiftId: { in: ids }, status: "ATIVO" } }),
  ]);
  const nomes = new Map(motoboys.map((m) => [m.id, m.nickname || m.fullName]));
  const nome = (id: string | null) => (id ? nomes.get(id) ?? "—" : null);

  const lista: ErroLinha[] = incs.map((i) => ({
    id: i.id, data: iso(dataDoShift.get(i.shiftId)!), origem: i.origin, numero: i.originalOrderNumber, cliente: i.customerName,
    tipoErro: i.errorType, descricao: i.description, setor: i.sector, envolvido: i.involvedName, responsabilidade: i.responsibility,
    motoboyReenvio: nome(i.motoboyId) ?? "—", motoboyReenvioId: i.motoboyId, motoboyRetornoId: i.returnFeeCents > 0 ? i.returnMotoboyId ?? i.motoboyId : null, motoboyOriginal: nome(i.originalMotoboyId),
    produtos: i.products.map((p) => `${p.qtyAffected}× ${p.name}`),
    produtosCents: i.productsCents, reentregaCents: i.reentregaFeeCents, retornoCents: i.returnFeeCents, outrasCents: i.otherExpenseCents,
    prejuizoCents: i.totalCents, evidenceId: i.evidenceId,
  }));

  const soma = (f: (l: ErroLinha) => number) => lista.reduce((a, l) => a + f(l), 0);
  const agrupar = (chave: (l: ErroLinha) => string) => {
    const m = new Map<string, { chave: string; qtd: number; prejuizoCents: number }>();
    for (const l of lista) {
      const k = chave(l);
      const x = m.get(k) ?? { chave: k, qtd: 0, prejuizoCents: 0 };
      x.qtd++;
      x.prejuizoCents += l.prejuizoCents;
      m.set(k, x);
    }
    return Array.from(m.values()).sort((a, b) => b.prejuizoCents - a.prejuizoCents);
  };
  const porTipo = agrupar((l) => l.tipoErro);
  const porSetor = agrupar((l) => l.setor?.trim() || "Sem setor informado");

  const taxaPorMotoboy = new Map<string, { nome: string; qtd: number; taxaCents: number }>();
  for (const i of incs) {
    const x = taxaPorMotoboy.get(i.motoboyId) ?? { nome: nome(i.motoboyId) ?? "—", qtd: 0, taxaCents: 0 };
    x.qtd++;
    x.taxaCents += i.reentregaFeeCents;
    taxaPorMotoboy.set(i.motoboyId, x);
  }

  const prejuizoCents = soma((l) => l.prejuizoCents);
  const insights: string[] = [];
  if (lista.length > 0) {
    insights.push(`${lista.length} pedido${lista.length === 1 ? "" : "s"} errado${lista.length === 1 ? "" : "s"} no período, custando ${formatBRL(prejuizoCents)}.`);
    if (entregas > 0) insights.push(`Isso é ${((lista.length / entregas) * 100).toFixed(1).replace(".", ",")}% das ${entregas} entregas lançadas.`);
    if (porTipo[0]) insights.push(`Maior causa: ${(TIPOS_ERRO as Record<string, string>)[porTipo[0].chave] ?? porTipo[0].chave} (${porTipo[0].qtd} caso${porTipo[0].qtd === 1 ? "" : "s"}).`);
    const comSetor = porSetor.filter((s) => s.chave !== "Sem setor informado");
    if (comSetor[0]) insights.push(`Setor com maior prejuízo: ${comSetor[0].chave}.`);
    const maior = [...lista].sort((a, b) => b.prejuizoCents - a.prejuizoCents)[0];
    insights.push(`Maior ocorrência: ${maior.numero ? `pedido ${maior.numero}` : "sem número"} (${maior.data.split("-").reverse().join("/")}), ${formatBRL(maior.prejuizoCents)}.`);
  }

  return {
    totais: {
      qtd: lista.length, entregasNoPeriodo: entregas, produtosCents: soma((l) => l.produtosCents), reentregaCents: soma((l) => l.reentregaCents),
      retornoCents: soma((l) => l.retornoCents), outrasCents: soma((l) => l.outrasCents), prejuizoCents,
    },
    porTipo, porSetor, taxasPorMotoboy: Array.from(taxaPorMotoboy.values()).sort((a, b) => b.taxaCents - a.taxaCents),
    insights, lista: lista.reverse(),
  };
}
