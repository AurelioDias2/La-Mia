import { dataOperacional, isoDia, validadeEfetiva, type Tx } from "@/lib/estoque-core";
import { lerConfig } from "@/lib/estoque-config";
import { pendenciasDeFechamento } from "@/lib/estoque-baixa";
import { consultarEstoque, ROTULO_SITUACAO } from "@/lib/estoque-situacao";
import { ZERO } from "@/lib/estoque-unidades";
import { ROTULO_SOLICITACAO, type TipoSolicitacao } from "@/lib/estoque-solicitacoes";

// Notificações são CALCULADAS a cada consulta (sempre refletem a situação real); a tabela só guarda quem já leu o quê.
// Cada aviso tem uma chave estável: ler some da lista de não lidas, e se a situação piora (ex.: venceu, ficou zerado) vira uma chave nova.

export type Severidade = "CRITICA" | "ALTA" | "MEDIA" | "INFO";
export type Notificacao = { key: string; tipo: string; grupo: string; severidade: Severidade; titulo: string; texto: string; href: string; lida: boolean };

const ORDEM_SEV: Record<Severidade, number> = { CRITICA: 0, ALTA: 1, MEDIA: 2, INFO: 3 };

export async function listarNotificacoes(tx: Tx, p: { userId: string; gestor: boolean; admin?: boolean }) {
  const cfg = await lerConfig(tx);
  const out: Omit<Notificacao, "lida">[] = [];

  // Estoque: zerado / crítico / baixo
  for (const l of await consultarEstoque(tx, { situacao: "ATENCAO" }, false)) {
    const sev: Severidade = l.situacao === "SEM_ESTOQUE" ? "CRITICA" : l.situacao === "CRITICO" ? "ALTA" : "MEDIA";
    out.push({ key: `EST:${l.situacao}:${l.id}`, tipo: "ESTOQUE", grupo: "Estoque", severidade: sev, titulo: `${l.name}: ${ROTULO_SITUACAO[l.situacao!].toLowerCase()}`, texto: `Disponível ${l.disponivel} ${l.unit.toLowerCase()}${l.minimo ? ` (mínimo ${l.minimo})` : ""}.`, href: `/estoque/itens/${l.id}` });
  }

  // Validade: avisa em cada marco configurado (30, 15, 7, 3, 1, 0 dias) e quando vence
  const hoje = dataOperacional();
  const marcos = [...cfg.diasAlertaValidade].sort((a, b) => a - b);
  const maior = Math.max(...marcos, 0);
  const grupos = await tx.stockMovement.groupBy({ by: ["lotId"], where: { lotId: { not: null } }, _sum: { quantity: true } });
  const vivos = grupos.filter((g) => (g._sum.quantity ?? ZERO).gt(0)).map((g) => g.lotId as string);
  const lotes = vivos.length ? await tx.stockLot.findMany({ where: { id: { in: vivos }, status: "UTIL", item: { active: true } }, include: { item: { select: { id: true, name: true } } } }) : [];
  for (const lote of lotes) {
    const v = validadeEfetiva(lote);
    if (!v) continue;
    const dias = Math.round((v.getTime() - hoje.getTime()) / 86400000);
    const href = `/estoque/itens/${lote.itemId}`;
    if (dias < 0) out.push({ key: `VENCIDO:${lote.id}`, tipo: "VALIDADE", grupo: "Validade", severidade: "CRITICA", titulo: `${lote.item.name}: lote ${lote.code} vencido`, texto: `Venceu em ${isoDia(v).split("-").reverse().join("/")}. Descarte ou registre a perda.`, href });
    else if (dias <= maior) {
      const marco = marcos.find((m) => dias <= m) ?? maior;
      out.push({ key: `VAL:${lote.id}:${marco}`, tipo: "VALIDADE", grupo: "Validade", severidade: dias <= 1 ? "CRITICA" : dias <= 7 ? "ALTA" : "MEDIA", titulo: `${lote.item.name}: lote ${lote.code} ${dias === 0 ? "vence hoje" : `vence em ${dias} dia${dias > 1 ? "s" : ""}`}`, texto: lote.openedAt ? "Embalagem aberta (validade depois de aberto)." : "Use primeiro (vence antes).", href });
    }
  }

  // Baixa diária pendente
  for (const b of await pendenciasDeFechamento(tx, 7)) {
    out.push({ key: `BAIXA:${b.dia}|${b.locationId}`, tipo: "BAIXA", grupo: "Baixa diária", severidade: b.atrasada ? "ALTA" : "MEDIA", titulo: `Baixa diária de ${b.setor} pendente`, texto: `Dia ${b.dia.split("-").reverse().join("/")}${b.atrasada ? " (atrasada)" : ""}. Lance o consumo ou marque “sem consumo”.`, href: `/estoque/baixa-diaria?dia=${b.dia}&local=${b.locationId}` });
  }

  // Notas aguardando conferência / possíveis duplicadas
  const notas = await tx.stockInvoice.findMany({ where: { status: { in: ["RASCUNHO", "EM_CONFERENCIA"] } }, select: { id: true, supplierName: true, number: true, duplicateOfId: true, createdById: true } });
  for (const n of notas) {
    if (!p.gestor && n.createdById !== p.userId) continue;
    out.push({ key: `NOTA:${n.id}`, tipo: "NOTA", grupo: "Notas fiscais", severidade: "MEDIA", titulo: `Nota ${n.number ?? ""} ${n.supplierName ? `de ${n.supplierName}` : ""} aguardando conferência`.replace(/\s+/g, " "), texto: "Confira os itens e dê entrada no estoque.", href: `/estoque/notas/${n.id}` });
    if (n.duplicateOfId && p.gestor) out.push({ key: `NOTADUP:${n.id}`, tipo: "NOTA", grupo: "Notas fiscais", severidade: "ALTA", titulo: `Nota ${n.number ?? ""} pode ser duplicada`, texto: "Já existe uma nota parecida. Confira antes de dar entrada.", href: `/estoque/notas/${n.id}` });
  }

  // Transferências entre locais: o Gestor aprova; quem está no destino confere o que chegou; divergência vai pro Gestor
  const trfs = await tx.stockTransfer.findMany({ where: { OR: [{ status: { in: ["SOLICITADA", "EM_TRANSITO"] } }, { status: "RECEBIDA", hasDivergence: true, receivedAt: { gte: new Date(hoje.getTime() - 7 * 86400000) } }] }, select: { id: true, number: true, status: true, fromLocationId: true, toLocationId: true, requestedById: true } });
  if (trfs.length) {
    const nomes = new Map((await tx.stockLocation.findMany({ select: { id: true, name: true } })).map((l) => [l.id, l.name]));
    for (const t of trfs) {
      const rota = `${nomes.get(t.fromLocationId) ?? "?"} → ${nomes.get(t.toLocationId) ?? "?"}`;
      if (t.status === "SOLICITADA" && p.gestor) out.push({ key: `TRF:${t.id}:SOL`, tipo: "TRANSFERENCIA", grupo: "Transferências", severidade: "ALTA", titulo: `Transferência #${t.number} aguardando aprovação`, texto: rota, href: "/estoque/transferencias" });
      if (t.status === "EM_TRANSITO") out.push({ key: `TRF:${t.id}:TRANSITO`, tipo: "TRANSFERENCIA", grupo: "Transferências", severidade: "MEDIA", titulo: `Transferência #${t.number} a caminho: confirme o recebimento`, texto: rota, href: "/estoque/transferencias" });
      if (t.status === "RECEBIDA" && p.gestor) out.push({ key: `TRF:${t.id}:DIV`, tipo: "TRANSFERENCIA", grupo: "Transferências", severidade: "ALTA", titulo: `Transferência #${t.number} chegou com diferença`, texto: `${rota}. O que faltou voltou para a origem.`, href: "/estoque/transferencias" });
    }
  }

  // Solicitações (excluir/adicionar com motivo): a Administração vê o que aprovar; quem pediu vê a resposta
  if (p.admin) {
    for (const r of await tx.stockRequest.findMany({ where: { status: "PENDENTE" }, select: { id: true, number: true, kind: true, targetLabel: true, reason: true } })) {
      out.push({ key: `SOL:${r.id}`, tipo: "SOLICITACAO", grupo: "Solicitações", severidade: "ALTA", titulo: `Pedido #${r.number}: ${ROTULO_SOLICITACAO[r.kind as TipoSolicitacao] ?? r.kind}${r.targetLabel ? ` — ${r.targetLabel}` : ""}`, texto: r.reason, href: "/estoque/solicitacoes" });
    }
  }
  const desdeSol = new Date(hoje.getTime() - 14 * 86400000);
  for (const r of await tx.stockRequest.findMany({ where: { requestedById: p.userId, status: { in: ["APROVADA", "RECUSADA"] }, resolvedAt: { gte: desdeSol }, resolvedById: { not: p.userId } }, select: { id: true, number: true, kind: true, status: true, targetLabel: true, resolutionNote: true, result: true } })) {
    out.push({ key: `SOLRES:${r.id}`, tipo: "SOLICITACAO", grupo: "Solicitações", severidade: "MEDIA", titulo: `Seu pedido #${r.number} foi ${r.status === "APROVADA" ? "aprovado" : "recusado"}${r.targetLabel ? ` — ${r.targetLabel}` : ""}`, texto: (r.status === "APROVADA" ? r.result : r.resolutionNote) ?? "", href: "/estoque/solicitacoes" });
  }

  // Pedidos de correção do operador: ele vê o resultado; a Administração vê o que pedir
  if (p.gestor) {
    for (const c of await tx.stockCorrection.findMany({ where: { status: "PENDENTE" }, select: { id: true, reason: true } })) out.push({ key: `CORR:${c.id}`, tipo: "CORRECAO", grupo: "Correções", severidade: "ALTA", titulo: "Correção de lançamento aguardando aprovação", texto: c.reason, href: "/estoque/correcoes" });
    for (const l of await tx.stockLoss.findMany({ where: { status: "PENDENTE" } })) out.push({ key: `PERDA:${l.id}`, tipo: "PERDA", grupo: "Perdas", severidade: "ALTA", titulo: "Perda acima do limite aguardando aprovação", texto: `Valor ${((l.costCents ?? 0) / 100).toFixed(2).replace(".", ",")} reais.`, href: "/estoque/perdas" });
    for (const c of await tx.stockCount.findMany({ where: { status: "EM_REVISAO" }, select: { id: true, number: true } })) out.push({ key: `INV:${c.id}`, tipo: "INVENTARIO", grupo: "Inventário", severidade: "ALTA", titulo: `Contagem #${c.number} com diferenças para revisar`, texto: "Aprove ou recuse as diferenças.", href: "/estoque/inventario" });
    const semMin = (await consultarEstoque(tx, { pendencia: true }, false)).filter((l) => l.pendencias.includes("SEM_MINIMO")).length;
    if (semMin) out.push({ key: `SEM_MINIMO:${semMin}`, tipo: "CADASTRO", grupo: "Cadastro", severidade: "INFO", titulo: `${semMin} ite${semMin > 1 ? "ns" : "m"} sem estoque mínimo`, texto: "Sem mínimo o sistema não consegue avisar quando acabar.", href: "/estoque/itens?pendencia=1" });
    // Aumento de preço: última compra × a anterior
    const desde = new Date(hoje.getTime() - 14 * 86400000);
    const recentes = await tx.stockMovement.findMany({ where: { kind: "ENTRADA", costCents: { gt: 0 }, operationalDate: { gte: desde }, reversedBy: null }, orderBy: { createdAt: "desc" }, select: { id: true, itemId: true, costCents: true, createdAt: true, item: { select: { name: true } } } });
    const vistos = new Set<string>();
    for (const m of recentes) {
      if (vistos.has(m.itemId)) continue;
      vistos.add(m.itemId);
      const ant = await tx.stockMovement.findFirst({ where: { itemId: m.itemId, kind: "ENTRADA", costCents: { gt: 0 }, createdAt: { lt: m.createdAt }, reversedBy: null }, orderBy: { createdAt: "desc" }, select: { costCents: true } });
      if (!ant?.costCents || !m.costCents) continue;
      const pct = ((m.costCents - ant.costCents) / ant.costCents) * 100;
      if (pct >= cfg.aumentoPrecoPct) out.push({ key: `PRECO:${m.id}`, tipo: "PRECO", grupo: "Preços", severidade: "MEDIA", titulo: `${m.item.name}: preço subiu ${pct.toFixed(0)}%`, texto: `Era ${(ant.costCents / 100).toFixed(2).replace(".", ",")} e agora ${(m.costCents / 100).toFixed(2).replace(".", ",")} por unidade.`, href: `/estoque/itens/${m.itemId}` });
    }
  }

  const lidas = new Set((await tx.stockNotificationRead.findMany({ where: { userId: p.userId, key: { in: out.map((o) => o.key) } }, select: { key: true } })).map((l) => l.key));
  const lista: Notificacao[] = out.map((o) => ({ ...o, lida: lidas.has(o.key) })).sort((a, b) => Number(a.lida) - Number(b.lida) || ORDEM_SEV[a.severidade] - ORDEM_SEV[b.severidade]);
  const porGrupo: Record<string, number> = {};
  for (const n of lista) if (!n.lida) porGrupo[n.grupo] = (porGrupo[n.grupo] ?? 0) + 1;
  return { notificacoes: lista, naoLidas: lista.filter((n) => !n.lida).length, porGrupo };
}

export async function marcarLidas(tx: Tx, userId: string, keys: string[]) {
  for (const key of keys.slice(0, 500)) await tx.stockNotificationRead.upsert({ where: { userId_key: { userId, key } }, update: { readAt: new Date() }, create: { userId, key } });
}
