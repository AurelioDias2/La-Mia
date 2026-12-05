import { Prisma, PrismaClient } from "@prisma/client";
import { dataDoExpediente } from "@/lib/delivery-date";
import { saldoDoCaixa, fechamentoAtivo } from "@/lib/delivery-caixa";
import { pendenciasDoEncerramento, valoresParaAnalisar } from "@/lib/delivery-fechamento";
import { ehSaidaExcepcional } from "@/lib/delivery-labels";
import { formatBRL } from "@/lib/money";

type Tx = PrismaClient | Prisma.TransactionClient;

export type ItemChecklist = {
  id: string;
  grupo: "DIA" | "ADMIN";
  titulo: string;
  /** ok = feito · pendente = falta fazer · atencao = feito/lançado mas pede um olhar · info = só informação */
  estado: "ok" | "pendente" | "atencao" | "info";
  detalhe?: string;
  href?: string;
  acao?: string;
};

/**
 * Checklist do dia, na ordem em que as coisas acontecem. Tudo é calculado do que já foi lançado (nada é marcado à mão).
 * Com `admin`, vem também a parte "Para a Administração" (pedidos de correção, conferências, Pix, dias antigos…).
 */
export async function checklistDoDia(tx: Tx, p: { admin: boolean; hoje?: Date }) {
  const hoje = p.hoje ?? dataDoExpediente();
  const shift = await tx.deliveryShift.findUnique({
    where: { businessDate: hoje },
    include: { motoboys: { include: { motoboy: { select: { fullName: true, nickname: true } } } } },
  });
  const itens: ItemChecklist[] = [];

  if (!shift) {
    itens.push({ id: "abrir", grupo: "DIA", titulo: "Abrir o expediente", estado: "pendente", detalhe: "Conte o dinheiro do caixa, tire a foto e escolha os motoboys do dia.", href: "/delivery/expediente/abrir", acao: "Abrir expediente" });
  } else {
    const id = shift.id;
    const [caixa, fechamentoCaixa, movs, pedidosAtivos, pedidosPend, erros, retornos, extras, closings, abertas, pend, analisar, reclam] = await Promise.all([
      saldoDoCaixa(tx, id),
      fechamentoAtivo(tx, id),
      tx.cashMovement.findMany({ where: { shiftId: id, status: "ATIVO" }, select: { kind: true, category: true } }),
      tx.deliveryOrder.count({ where: { shiftId: id, status: "ATIVO" } }),
      tx.deliveryOrder.count({ where: { shiftId: id, status: "ATIVO", reviewStatus: "PENDENTE" } }),
      tx.wrongOrderIncident.findMany({ where: { shiftId: id, status: "ATIVO" }, select: { reviewStatus: true, totalCents: true } }),
      tx.motoboyReturn.count({ where: { shiftId: id, status: "ATIVO" } }),
      tx.extraFee.findMany({ where: { shiftId: id, status: "ATIVO" }, select: { reviewStatus: true } }),
      tx.motoboyClosing.findMany({ where: { shiftId: id, status: "ATIVO" }, select: { divergenceCents: true, divergenceStatus: true } }),
      tx.cardMachineAssignment.findMany({ where: { shiftId: id, returnedAt: null }, include: { machine: { select: { label: true } }, motoboy: { select: { fullName: true, nickname: true } } } }),
      pendenciasDoEncerramento(tx, id),
      valoresParaAnalisar(tx, id),
      tx.complaint.findMany({ where: { shiftId: id, status: "ATIVO" }, select: { resolution: true, customerMood: true } }),
    ]);
    const encerrado = shift.status !== "ABERTO";

    itens.push({ id: "abrir", grupo: "DIA", titulo: "Expediente aberto", estado: "ok", detalhe: `Caixa inicial ${formatBRL(shift.openingCashCents)}${shift.expectedOpeningCents != null && shift.expectedOpeningCents !== shift.openingCashCents ? ` — diferente do último fechamento (${formatBRL(shift.expectedOpeningCents)})` : ""}`, href: "/delivery" });
    if (shift.expectedOpeningCents != null && shift.expectedOpeningCents !== shift.openingCashCents) {
      itens[itens.length - 1].estado = "atencao";
    }

    itens.push(
      shift.motoboys.length > 0
        ? { id: "motoboys", grupo: "DIA", titulo: "Motoboys do dia", estado: "ok", detalhe: shift.motoboys.map((m) => m.motoboy.nickname || m.motoboy.fullName).join(", "), href: "/delivery" }
        : { id: "motoboys", grupo: "DIA", titulo: "Motoboys do dia", estado: "pendente", detalhe: "Nenhum motoboy no expediente ainda.", href: "/delivery", acao: "Adicionar motoboy" }
    );

    itens.push({ id: "entregas", grupo: "DIA", titulo: "Entregas lançadas", estado: pedidosAtivos > 0 ? "info" : "info", detalhe: `${pedidosAtivos} entrega(s) no dia`, href: "/delivery/entregas", acao: "Lançar / ver entregas" });
    if (pedidosPend > 0) itens.push({ id: "conferir", grupo: "DIA", titulo: "Entregas aguardando conferência", estado: "atencao", detalhe: `${pedidosPend} entrega(s) com alerta (valor, bairro, foto…) — a Administração confere.`, href: "/delivery/entregas", acao: "Ver entregas" });

    if (analisar.length > 0) {
      const abertos = analisar.filter((a) => !a.conferido).length;
      itens.push({ id: "valores", grupo: "DIA", titulo: "Valores para analisar ao fechar o caixa", estado: abertos > 0 ? "atencao" : "ok", detalhe: `${analisar.length} entrega(s) com bairro fora da tabela ou valor diferente da tabela${abertos > 0 ? ` (${abertos} ainda sem conferir)` : " (todas conferidas)"}.`, href: "/delivery/fechamento", acao: "Ver valores" });
    }

    if (erros.length + retornos + extras.length > 0) {
      itens.push({ id: "ocorrencias", grupo: "DIA", titulo: "Pedidos errados, retornos e taxas extras", estado: "info", detalhe: `${erros.length} pedido(s) errado(s) (prejuízo ${formatBRL(erros.reduce((a, e) => a + e.totalCents, 0))}), ${retornos} retorno(s), ${extras.length} taxa(s) extra(s)`, href: "/delivery/ocorrencias" });
    }

    {
      const semResposta = reclam.filter((r) => !r.resolution || !r.customerMood).length;
      const problemas = reclam.filter((r) => r.resolution === "NAO_SOLUCIONADO" || r.customerMood === "CHATEADO").length;
      itens.push(
        reclam.length === 0
          ? { id: "reclamacoes", grupo: "DIA", titulo: "Reclamações do dia", estado: "info", detalhe: "Nenhuma reclamação registrada. Se um cliente reclamar, registre com o print da conversa.", href: "/delivery/reclamacoes", acao: "Registrar reclamação" }
          : semResposta > 0
            ? { id: "reclamacoes", grupo: "DIA", titulo: "Reclamações do dia: responder no fim do dia", estado: "pendente", detalhe: `${semResposta} de ${reclam.length} ainda sem resposta (foi solucionado? o cliente ficou tranquilo?).`, href: "/delivery/reclamacoes", acao: "Responder" }
            : { id: "reclamacoes", grupo: "DIA", titulo: "Reclamações do dia", estado: problemas > 0 ? "atencao" : "ok", detalhe: `${reclam.length} reclamação(ões) respondida(s)${problemas > 0 ? `, ${problemas} não solucionada(s) ou com cliente chateado` : ""}.`, href: "/delivery/reclamacoes" }
      );
    }

    itens.push(
      abertas.length === 0
        ? { id: "maquininhas", grupo: "DIA", titulo: "Maquininhas devolvidas", estado: "ok", detalhe: "Nenhuma maquininha na rua.", href: "/delivery/maquininhas" }
        : { id: "maquininhas", grupo: "DIA", titulo: "Maquininhas devolvidas", estado: "pendente", detalhe: abertas.map((a) => `${a.machine.label} com ${a.motoboy.nickname || a.motoboy.fullName}`).join("; "), href: "/delivery/maquininhas", acao: "Registrar devolução" }
    );

    const faltam = pend.filter((x) => x.endsWith("ainda não foi fechado"));
    itens.push(
      faltam.length === 0
        ? { id: "fechar-motoboys", grupo: "DIA", titulo: "Motoboys fechados (site próprio + extrato)", estado: "ok", detalhe: `${closings.length} fechamento(s) feito(s)`, href: "/delivery/fechamento" }
        : { id: "fechar-motoboys", grupo: "DIA", titulo: "Motoboys fechados (site próprio + extrato)", estado: "pendente", detalhe: faltam.map((x) => x.replace(" ainda não foi fechado", "")).join(", ") + " ainda não fechou.", href: "/delivery/fechamento", acao: "Fechar motoboys" }
    );
    const divs = closings.filter((c) => c.divergenceCents !== 0).length;
    const divsPendentes = closings.filter((c) => c.divergenceStatus === "PENDENTE").length;
    const aCobrar = await tx.motoboyPendency.findMany({ where: { status: "ABERTA" }, select: { kind: true, amountCents: true, motoboy: { select: { fullName: true, nickname: true } } } });
    if (aCobrar.length > 0) {
      const nomes = Array.from(new Set(aCobrar.map((x) => x.motoboy.nickname || x.motoboy.fullName))).join(", ");
      const dinheiroCents = aCobrar.reduce((a, x) => a + (x.amountCents ?? 0), 0);
      itens.push({ id: "cobrar-motoboys", grupo: "DIA", titulo: "Cobrar motoboys (ficou em aberto)", estado: "pendente", detalhe: `${aCobrar.length} pendência(s) com ${nomes}${dinheiroCents > 0 ? ` — ${formatBRL(dinheiroCents)} em dinheiro` : ""}. Dinheiro, maquininha ou comanda que ficou na rua.`, href: "/delivery/pendencias", acao: "Cobrar" });
    }
    if (divs > 0) {
      itens.push(
        divsPendentes > 0
          ? { id: "divergencias", grupo: "DIA", titulo: "Divergências esperando a Administração", estado: "atencao", detalhe: `${divsPendentes} motoboy(s) informaram valor diferente do sistema. A equipe já justificou; a Administração decide o valor.`, href: "/delivery/fechamento" }
          : { id: "divergencias", grupo: "DIA", titulo: "Divergências no valor informado pelos motoboys", estado: "atencao", detalhe: `${divs} motoboy(s) informaram valor diferente do sistema — a Administração já decidiu.`, href: "/delivery/relatorio", acao: "Ver relatório" }
      );
    }

    const excepcionais = movs.filter(ehSaidaExcepcional).length;
    itens.push({ id: "caixa-saidas", grupo: "DIA", titulo: "Saídas do caixa", estado: excepcionais > 0 ? "atencao" : "info", detalhe: `${movs.filter((m) => m.kind === "SAIDA").length} saída(s)${excepcionais > 0 ? `, ${excepcionais} que não são troco (exceção)` : ""}`, href: "/delivery/caixa" });

    itens.push(
      fechamentoCaixa
        ? { id: "caixa", grupo: "DIA", titulo: "Caixa fechado", estado: fechamentoCaixa.divergenceCents !== 0 ? "atencao" : "ok", detalhe: `Contado ${formatBRL(fechamentoCaixa.countedCents)}${fechamentoCaixa.divergenceCents !== 0 ? ` — divergência ${formatBRL(fechamentoCaixa.divergenceCents)}` : ""}`, href: "/delivery/caixa" }
        : { id: "caixa", grupo: "DIA", titulo: "Caixa fechado", estado: "pendente", detalhe: `Esperado agora: ${formatBRL(caixa.esperadoCents)}. Conte o dinheiro e mande a foto.`, href: "/delivery/caixa", acao: "Fechar caixa" }
    );

    itens.push(
      encerrado
        ? { id: "encerrar", grupo: "DIA", titulo: "Dia encerrado e enviado", estado: shift.status === "PENDENTE" ? "atencao" : "ok", detalhe: shift.status === "PENDENTE" ? `Enviado com pendências: ${shift.closingPendencies.join("; ")}` : "Amanhã é só abrir o expediente de novo.", href: "/delivery/fechamento" }
        : { id: "encerrar", grupo: "DIA", titulo: "Encerrar e enviar o dia", estado: "pendente", detalhe: fechamentoCaixa && pend.length === 0 ? "Tudo pronto: é só encerrar." : "Resolva os itens acima e depois encerre.", href: "/delivery/fechamento", acao: "Encerrar o dia" }
    );
  }

  if (p.admin) {
    const seteDias = new Date(hoje.getTime() - 7 * 86400000);
    const [solicitacoes, pedidosPend, incPend, extrasPend, pix, antigos, comPendencia, taxasManuais, divergencias] = await Promise.all([
      tx.deliveryChangeRequest.count({ where: { status: "PENDENTE" } }),
      tx.deliveryOrder.count({ where: { status: "ATIVO", reviewStatus: "PENDENTE", shift: { businessDate: { gte: seteDias } } } }),
      tx.wrongOrderIncident.count({ where: { status: "ATIVO", reviewStatus: "PENDENTE", shift: { businessDate: { gte: seteDias } } } }),
      tx.extraFee.count({ where: { status: "ATIVO", reviewStatus: "PENDENTE", shift: { businessDate: { gte: seteDias } } } }),
      tx.motoboy.count({ where: { pixPendingReview: true } }),
      tx.deliveryShift.count({ where: { status: "ABERTO", businessDate: { lt: hoje } } }),
      tx.deliveryShift.count({ where: { status: "PENDENTE", businessDate: { gte: new Date(hoje.getTime() - 30 * 86400000) } } }),
      tx.deliveryOrder.count({ where: { status: "ATIVO", feeProvisional: true, shift: { businessDate: { gte: seteDias } } } }),
      tx.motoboyClosing.count({ where: { status: "ATIVO", divergenceStatus: "PENDENTE" } }),
    ]);
    const lin = (id: string, titulo: string, n: number, detalhe: string, href: string, acao: string): ItemChecklist =>
      n > 0 ? { id, grupo: "ADMIN", titulo, estado: "pendente", detalhe, href, acao } : { id, grupo: "ADMIN", titulo, estado: "ok", detalhe: "Nada pendente.", href };
    itens.push(
      lin("adm-solicitacoes", "Pedidos de correção da equipe", solicitacoes, `${solicitacoes} aguardando a sua resposta.`, "/delivery/solicitacoes", "Responder"),
      lin("adm-divergencias", "Divergências de motoboys para decidir", divergencias, `${divergencias} fechamento(s) em que o motoboy informou um valor diferente do sistema: aprove, mantenha ou ajuste.`, "/delivery/fechamento", "Decidir"),
      lin("adm-conferir", "Entregas e ocorrências a conferir (7 dias)", pedidosPend + incPend + extrasPend, `${pedidosPend} entrega(s), ${incPend} pedido(s) errado(s), ${extrasPend} taxa(s) extra(s) com alerta.`, "/delivery/fotos?filtro=ATENCAO", "Conferir fotos"),
      lin("adm-taxas", "Taxas de bairro digitadas na mão (7 dias)", taxasManuais, `${taxasManuais} entrega(s) com valor provisório — aprove ou cadastre o bairro.`, "/delivery/analises", "Avaliar nas Análises"),
      lin("adm-pix", "Chaves Pix em conferência", pix, `${pix} motoboy(s) com chave nova esperando a sua aprovação (não dá pra pagar até aprovar).`, "/delivery/motoboys", "Aprovar Pix"),
      lin("adm-abertos", "Dias antigos ainda abertos", antigos, `${antigos} dia(s) anterior(es) nunca foi/foram encerrado(s).`, "/delivery/dias", "Ver dias"),
      lin("adm-dias", "Dias enviados com pendências (30 dias)", comPendencia, `${comPendencia} dia(s) foram encerrados com coisa faltando.`, "/delivery/dias", "Ver dias")
    );
  }

  const dia = itens.filter((i) => i.grupo === "DIA" && i.estado !== "info");
  const feitos = dia.filter((i) => i.estado === "ok" || i.estado === "atencao").length;
  return { data: hoje.toISOString().slice(0, 10), expediente: shift ? shift.status : null, itens, progresso: { feitos, total: dia.length } };
}
