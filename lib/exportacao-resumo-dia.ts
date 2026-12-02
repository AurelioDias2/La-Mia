// Resumo COMPLETO do dia (mensagem / PDF / Excel): tudo que aconteceu, detalhado, num lugar só.
import type { Documento, Secao, Celula } from "@/lib/exportacao";
import type { resumoDetalhadoDoDia } from "@/lib/delivery-resumo-dia";
import { ORIGENS_PEDIDO, ROTULO_CATEGORIA, TIPOS_ERRO, HUMOR_CLIENTE, RESOLUCAO_RECLAMACAO, TIPOS_RECLAMACAO } from "@/lib/delivery-labels";
import { TIPOS_SOLICITACAO } from "@/lib/delivery-solicitacoes";
import { AJUDA_COMBUSTIVEL_CENTS } from "@/lib/delivery-regras";

type Resumo = Awaited<ReturnType<typeof resumoDetalhadoDoDia>>;

const br = (iso: string) => iso.split("-").reverse().join("/");
const hora = (d: Date | string) => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const fmt = (c: number | null) => (c == null ? "—" : `R$ ${(c / 100).toFixed(2).replace(".", ",")}`);
const plural = (n: number, s: string, p: string) => `${n} ${n === 1 ? s : p}`;
const origemLabel = (o: string) => (ORIGENS_PEDIDO as Record<string, string>)[o] ?? o;
const tipoErro = (t: string) => (TIPOS_ERRO as Record<string, string>)[t] ?? t;

type Conf = NonNullable<Resumo["motoboys"][number]["conferenciaSite"]>;
function textoConferencia(c: Conf): string {
  const l = c.leitura;
  if (c.estado === "SEM_FOTO") return "SEM FOTO do relatório do site";
  if (c.estado === "NAO_LIDO") return "foto enviada, mas não consegui ler — conferir a foto";
  const lido = `${l!.entregas ?? "?"} entregas · ${fmt(l!.totalCents)}`;
  if (c.estado === "CONFERE") return `CONFERE: ${lido}`;
  return `DIFERENTE: a foto mostra ${lido} (digitado ${c.diferencaCents! > 0 ? "a mais" : "a menos"}: ${fmt(Math.abs(c.diferencaCents!))}${c.diferencaEntregas ? `, ${Math.abs(c.diferencaEntregas)} entrega(s) de diferença` : ""}) — VALOR CORRETO para o motoboy segundo a foto: ${fmt(l!.totalCents)}`;
}

export function docResumoDia(r: Resumo): Documento {
  const g = r.geral;
  const secoes: Secao[] = [];

  // ---- números por motoboy (a mesma conta do fechamento) ----
  type Entrega = { hora: Date; rota: string; origem: string; numero: string | null; cliente: string | null; bairro: string | null; lojaCents: number | null; ifoodCents: number | null; jaNoSite: boolean; provisoria: boolean };
  const porMotoboy = r.motoboys.filter((m) => m.dia).map((m) => {
    const d = m.dia!;
    const entregas: Entrega[] = [];
    for (const rota of d.rotas) for (const p of rota.pedidos) if (p.status === "ATIVO") entregas.push({ ...p, rota: `Rota ${rota.numero}` });
    for (const p of d.soltos) if (p.status === "ATIVO") entregas.push({ ...p, rota: "—" });
    entregas.sort((a, b) => new Date(a.hora).getTime() - new Date(b.hora).getTime());
    const contadas = entregas.filter((e) => !e.jaNoSite);
    const ifood = contadas.filter((e) => e.origem === "IFOOD");
    const manual = contadas.filter((e) => e.origem !== "IFOOD");
    return {
      nome: m.nome, d, entregas, conf: m.conferenciaSite, ifoodQtd: ifood.length, manualQtd: manual.length,
      ifoodCents: ifood.reduce((a, e) => a + (e.lojaCents ?? 0), 0), manualCents: manual.reduce((a, e) => a + (e.lojaCents ?? 0), 0),
      fotoIfoodCents: ifood.reduce((a, e) => a + (e.ifoodCents ?? 0), 0), temFotoIfood: ifood.some((e) => e.ifoodCents != null),
    };
  });
  const soma = (f: (m: (typeof porMotoboy)[number]) => number) => porMotoboy.reduce((a, m) => a + f(m), 0);
  const totalMotoboys = soma((m) => m.d.totalDiaCents);
  const totalEntregas = soma((m) => m.ifoodQtd + m.manualQtd);
  const e = r.erros;
  const errosOrdem = [...e.lista].reverse(); // do mais antigo pro mais novo
  const reclamacoes = g.reclamacoes;
  const semResposta = reclamacoes.filter((c) => !c.respondida).length;

  // ---- 1. resumo geral ----
  const resumo: Extract<Secao, { tipo: "linhas" }> = {
    tipo: "linhas", titulo: "Resumo do dia",
    linhas: [
      { rotulo: "Entregas feitas (iFood + manuais)", valor: `${totalEntregas} (${soma((m) => m.ifoodQtd)} iFood, ${soma((m) => m.manualQtd)} manuais)` },
      { rotulo: "Site próprio / Consumer (entregas dos fechamentos)", valor: `${soma((m) => m.d.fechamento?.siteCount ?? 0)} · ${fmt(soma((m) => m.d.fechamento?.siteCents ?? 0))}` },
      { rotulo: "TOTAL dos motoboys no dia", valor: { c: totalMotoboys }, destaque: true },
      { rotulo: "  iFood (valor pago pela loja)", valor: { c: soma((m) => m.ifoodCents) } },
      { rotulo: "  Entregas manuais", valor: { c: soma((m) => m.manualCents) } },
      { rotulo: "  Site próprio", valor: { c: soma((m) => m.d.fechamento?.siteCents ?? 0) } },
      { rotulo: "  Reentregas + retornos", valor: { c: soma((m) => m.d.calculo.reentregaCents + m.d.calculo.retornoCents) } },
      { rotulo: "  Taxas extras", valor: { c: soma((m) => m.d.calculo.extrasCents) } },
      { rotulo: `  Ajuda de combustível (${fmt(AJUDA_COMBUSTIVEL_CENTS)} por motoboy)`, valor: { c: soma((m) => m.d.calculo.ajudaCombustivelCents) } },
      { rotulo: "Informado pelos motoboys (fechados)", valor: { c: g.totais.informadoCents } },
      { rotulo: "Divergência nos fechamentos", valor: { c: g.totais.divergenciaCents } },
      { rotulo: "Passado no cartão (extratos)", valor: { c: g.totais.cartaoCents } },
      { rotulo: "Dinheiro entregue pelos motoboys", valor: { c: g.totais.dinheiroEntregueCents } },
      { rotulo: "Caixa: abertura", valor: { c: r.abertura.cents } },
      { rotulo: "Caixa: esperado", valor: { c: g.caixa.esperadoCents } },
      { rotulo: "Caixa: contado no fechamento", valor: r.caixaContadoCents != null ? { c: r.caixaContadoCents } : "ainda aberto" },
      ...(g.caixa.divergenciaCents ? [{ rotulo: "Caixa: divergência", valor: { c: g.caixa.divergenciaCents } }] : []),
      { rotulo: "Saídas do caixa que não são troco", valor: `${g.saidasExcepcionais.qtd} · ${fmt(g.saidasExcepcionais.totalCents)}` },
      { rotulo: "PEDIDOS ERRADOS", valor: e.totais.qtd === 0 ? "nenhum" : `${e.totais.qtd} · prejuízo ${fmt(e.totais.prejuizoCents)}`, destaque: e.totais.qtd > 0 },
      { rotulo: "Reclamações de clientes", valor: reclamacoes.length === 0 ? "nenhuma" : `${reclamacoes.length}${semResposta ? ` (${semResposta} sem resposta)` : " (todas respondidas)"}` },
      { rotulo: "Pedidos de correção da equipe", valor: r.correcoes.length === 0 ? "nenhum" : `${r.correcoes.length} (${r.correcoes.filter((c) => c.status === "PENDENTE").length} pendente(s))` },
    ],
  };
  secoes.push(resumo);
  if (porMotoboy.length > 1) secoes.push({ tipo: "barras", titulo: "Total por motoboy", barras: porMotoboy.map((m) => ({ rotulo: m.nome, centavos: m.d.totalDiaCents })) });

  // (o detalhe de cada motoboy vem no fim do relatório)
  // ---- 3. pedidos errados: quanto custou e quem errou ----
  if (e.lista.length === 0) {
    secoes.push({ tipo: "texto", titulo: "Pedidos errados", paragrafos: ["Nenhum pedido errado registrado hoje."] });
  } else {
    const porOrigem = new Map<string, { qtd: number; cents: number }>();
    const porPessoa = new Map<string, { pessoa: string; setor: string; qtd: number; cents: number }>();
    for (const x of errosOrdem) {
      const o = porOrigem.get(x.origem) ?? { qtd: 0, cents: 0 };
      o.qtd++; o.cents += x.prejuizoCents; porOrigem.set(x.origem, o);
      const pessoa = x.envolvido?.trim() || "Não identificado";
      const k = `${pessoa}|${x.setor?.trim() ?? ""}`;
      const p = porPessoa.get(k) ?? { pessoa, setor: x.setor?.trim() || "—", qtd: 0, cents: 0 };
      p.qtd++; p.cents += x.prejuizoCents; porPessoa.set(k, p);
    }
    secoes.push({
      tipo: "linhas", titulo: "Pedidos errados e prejuízo da loja",
      linhas: [
        { rotulo: "Pedidos errados no dia", valor: `${e.totais.qtd} de ${e.totais.entregasNoPeriodo} entregas` },
        ...Array.from(porOrigem.entries()).map(([o, v]) => ({ rotulo: `  Pedidos do ${origemLabel(o)}`, valor: `${plural(v.qtd, "pedido", "pedidos")} · prejuízo ${fmt(v.cents)}` })),
        { rotulo: "Cookies/produtos que foram errados (valor de comanda)", valor: { c: e.totais.produtosCents } },
        { rotulo: "Entregas de reenvio (taxa paga ao outro motoboy)", valor: { c: e.totais.reentregaCents } },
        { rotulo: "Retornos", valor: { c: e.totais.retornoCents } },
        { rotulo: "Outras despesas", valor: { c: e.totais.outrasCents } },
        { rotulo: "PREJUÍZO TOTAL do dia com erros", valor: { c: e.totais.prejuizoCents }, destaque: true },
      ],
    });
    secoes.push({
      tipo: "tabela", titulo: "Quem errou (equipe)",
      colunas: [{ titulo: "Pessoa", peso: 2 }, { titulo: "Setor", peso: 1.6 }, { titulo: "Pedidos errados", peso: 1, }, { titulo: "Prejuízo", peso: 1.2, dinheiro: true }],
      linhas: Array.from(porPessoa.values()).sort((a, b) => b.cents - a.cents).map((p) => [p.pessoa, p.setor, p.qtd, { c: p.cents }]),
    });
    secoes.push({
      tipo: "tabela", titulo: "Cada pedido errado",
      colunas: [{ titulo: "Pedido", peso: 1.5 }, { titulo: "Cliente", peso: 1.5 }, { titulo: "Erro", peso: 1.8 }, { titulo: "Cookies", peso: 2 }, { titulo: "Quem errou", peso: 1.5 }, { titulo: "1ª entrega", peso: 1.1 }, { titulo: "Reenvio por", peso: 1.1 }, { titulo: "Taxa", peso: 0.9, dinheiro: true }, { titulo: "Prejuízo", peso: 1.1, dinheiro: true }],
      linhas: errosOrdem.map((x) => [`${origemLabel(x.origem)}${x.numero ? ` #${x.numero}` : ""}`, x.cliente ?? "", tipoErro(x.tipoErro), x.produtos.join(", "), `${x.envolvido ?? "não identificado"}${x.setor ? ` (${x.setor})` : ""}`, x.motoboyOriginal ?? "—", x.motoboyReenvio, { c: x.reentregaCents }, { c: x.prejuizoCents }]),
    });
    secoes.push({
      tipo: "fotos", titulo: "Fotos dos pedidos errados",
      itens: errosOrdem.map((x) => ({ legenda: `${origemLabel(x.origem)}${x.numero ? ` #${x.numero}` : ""} · ${x.cliente ?? "sem nome"} · ${tipoErro(x.tipoErro)} · quem errou: ${x.envolvido ?? "não identificado"} · prejuízo ${fmt(x.prejuizoCents)} (reenvio por ${x.motoboyReenvio}, taxa ${fmt(x.reentregaCents)})`, evidenceId: x.evidenceId })),
    });
  }

  // ---- 4. valores para analisar ----
  if (g.valoresParaAnalisar.length > 0) {
    secoes.push({
      tipo: "tabela", titulo: "Valores para analisar (fora da tabela ou diferentes dela)",
      colunas: [{ titulo: "Pedido", peso: 1 }, { titulo: "Cliente", peso: 1.6 }, { titulo: "Bairro", peso: 1.8 }, { titulo: "Motoboy", peso: 1.2 }, { titulo: "Pago", peso: 1, dinheiro: true }, { titulo: "Tabela", peso: 1, dinheiro: true }, { titulo: "Motivo", peso: 2 }],
      linhas: g.valoresParaAnalisar.map((v) => [v.numero ?? "", v.cliente ?? "", v.bairro ?? "", v.motoboy, { c: v.pagoCents ?? 0 }, v.tabelaCents != null ? { c: v.tabelaCents } : "—", `${v.motivo}${v.conferido ? " (conferido)" : ""}`]),
    });
  }

  // ---- 5. reclamações ----
  if (reclamacoes.length > 0) {
    const tipo = (t: string) => (TIPOS_RECLAMACAO as Record<string, string>)[t] ?? t;
    const situacao = (c: (typeof reclamacoes)[number]) => (c.respondida ? `${(RESOLUCAO_RECLAMACAO as Record<string, string>)[c.resolucao!]} · ${(HUMOR_CLIENTE as Record<string, string>)[c.humor!]}${c.observacao ? ` — ${c.observacao}` : ""}` : "SEM RESPOSTA ainda");
    secoes.push({
      tipo: "tabela", titulo: `Reclamações de clientes (${reclamacoes.length})`,
      colunas: [{ titulo: "Hora", peso: 0.8 }, { titulo: "Cliente", peso: 1.4 }, { titulo: "Pedido", peso: 0.8 }, { titulo: "Tipo", peso: 1.6 }, { titulo: "O que o cliente disse", peso: 2.6 }, { titulo: "Situação", peso: 2.4 }],
      linhas: reclamacoes.map((c) => [hora(c.hora), c.cliente ?? "", c.pedido ?? "", tipo(c.tipo), c.descricao, situacao(c)]),
    });
    secoes.push({ tipo: "fotos", titulo: "Prints das conversas com os clientes", itens: reclamacoes.map((c) => ({ legenda: `${hora(c.hora)} · ${c.cliente ?? "cliente"}${c.pedido ? ` · pedido #${c.pedido}` : ""} · ${tipo(c.tipo)} · ${situacao(c)}`, evidenceId: c.evidenceId })) });
  } else {
    secoes.push({ tipo: "texto", titulo: "Reclamações de clientes", paragrafos: ["Nenhuma reclamação registrada hoje."] });
  }

  // ---- 6. caixa: saídas que não são troco ----
  if (r.saidasExcepcionais.length > 0) {
    secoes.push({
      tipo: "tabela", titulo: "Saídas do caixa que não são troco",
      colunas: [{ titulo: "Hora", peso: 0.8 }, { titulo: "Tipo", peso: 1.6 }, { titulo: "Quem recebeu", peso: 1.6 }, { titulo: "Motivo", peso: 3 }, { titulo: "Valor", peso: 1.1, dinheiro: true }],
      linhas: r.saidasExcepcionais.map((s) => [hora(s.hora), ROTULO_CATEGORIA[s.categoria] ?? s.categoria, s.party, s.motivo, { c: s.valorCents }]),
    });
    secoes.push({ tipo: "fotos", titulo: "Comprovantes das saídas do caixa", itens: r.saidasExcepcionais.map((s) => ({ legenda: `${hora(s.hora)} · ${ROTULO_CATEGORIA[s.categoria] ?? s.categoria} · ${s.party} · ${fmt(s.valorCents)} — ${s.motivo}`, evidenceId: s.evidenceId })) });
  }

  // ---- 7. pedidos de correção + pendências ----
  if (r.correcoes.length > 0) {
    secoes.push({
      tipo: "tabela", titulo: "Pedidos de correção feitos pela equipe",
      colunas: [{ titulo: "Hora", peso: 0.8 }, { titulo: "Tipo", peso: 1.8 }, { titulo: "Lançamento", peso: 3 }, { titulo: "O que a equipe escreveu", peso: 3 }, { titulo: "Situação", peso: 1.8 }],
      linhas: r.correcoes.map((c) => [hora(c.hora), (TIPOS_SOLICITACAO as Record<string, { rotulo: string }>)[c.kind]?.rotulo ?? c.kind, c.summary, c.message, c.status === "PENDENTE" ? "aguardando" : `${c.status === "APROVADA" ? "aprovada" : "recusada"}${c.nota ? ` — ${c.nota}` : ""}`]),
    });
  }
  const abertas = r.emAberto.filter((x) => x.situacao === "ABERTA");
  if (abertas.length > 0) {
    secoes.push({
      tipo: "tabela", titulo: "Em aberto com motoboys (cobrar na abertura do próximo dia)",
      colunas: [{ titulo: "Motoboy", peso: 1.4 }, { titulo: "Dia", peso: 0.9 }, { titulo: "O que ficou em aberto", peso: 4 }, { titulo: "Valor", peso: 1.1, dinheiro: true }],
      linhas: abertas.map((x) => [x.motoboy, br(x.dia), x.descricao, x.valorCents != null ? { c: x.valorCents - x.recebidoCents } : "—"]),
    });
  }
  const pend: string[] = [...g.encerramento.pendencias];
  if (g.pendencias.pedidos + g.pendencias.ocorrencias > 0) pend.push(`${g.pendencias.pedidos} entrega(s) e ${g.pendencias.ocorrencias} ocorrência(s) aguardando conferência da Administração.`);
  secoes.push({ tipo: "texto", titulo: "Pendências", paragrafos: pend.length > 0 ? pend : ["Nada pendente."] });

  // ---- cada motoboy: totais + cada entrega (vai no fim) ----
  const detalhe: Secao[] = [];
  for (const m of porMotoboy) {
    const f = m.d.fechamento;
    const linhas: Extract<Secao, { tipo: "linhas" }>["linhas"] = [
      { rotulo: `Entregas iFood (${m.ifoodQtd})`, valor: { c: m.ifoodCents } },
      ...(m.temFotoIfood ? [{ rotulo: "  Valor de entrega que aparece nas fotos do iFood (só informativo)", valor: { c: m.fotoIfoodCents } }] : []),
      { rotulo: `Entregas manuais (${m.manualQtd})`, valor: { c: m.manualCents } },
      { rotulo: `Feito no site próprio / sistema${f ? ` — digitado no fechamento (${f.siteCount} entregas)` : ""}`, valor: f ? { c: f.siteCents } : "ainda não fechado" },
      ...(m.conf ? [{ rotulo: "  Foto do relatório do site (lida pelo sistema)", valor: textoConferencia(m.conf) }] : []),
      { rotulo: "Reentregas", valor: { c: m.d.calculo.reentregaCents } },
      { rotulo: "Retornos", valor: { c: m.d.calculo.retornoCents } },
      { rotulo: "Taxas extras", valor: { c: m.d.calculo.extrasCents } },
      { rotulo: "Ajuda de combustível", valor: { c: m.d.calculo.ajudaCombustivelCents } },
      { rotulo: "TOTAL do motoboy no dia", valor: { c: m.d.totalDiaCents }, destaque: true },
    ];
    if (f) {
      linhas.push({ rotulo: "O motoboy informou", valor: { c: f.informadoCents } });
      if (f.divergenciaCents !== 0) linhas.push({ rotulo: "Divergência", valor: `${fmt(f.divergenciaCents)}${f.motivo ? ` — ${f.motivo}` : ""}` });
      if (f.cartaoCents > 0) linhas.push({ rotulo: "Passado no cartão (extrato)", valor: { c: f.cartaoCents } });
      if (f.dinheiroEntregueCents > 0) linhas.push({ rotulo: "Dinheiro entregue no caixa", valor: { c: f.dinheiroEntregueCents } });
    } else linhas.push({ rotulo: "Situação", valor: "motoboy ainda não foi fechado" });
    detalhe.push({ tipo: "linhas", titulo: `Motoboy: ${m.nome} — ${fmt(m.d.totalDiaCents)}`, linhas });

    const linhasEntregas: Celula[][] = m.entregas.map((x) => [hora(x.hora), x.rota, `${origemLabel(x.origem)}${x.numero ? ` #${x.numero}` : ""}`, x.cliente ?? "", x.bairro ?? "", x.jaNoSite ? "já no site" : { c: x.lojaCents ?? 0 }, x.ifoodCents != null ? { c: x.ifoodCents } : "—"]);
    if (linhasEntregas.length > 0) {
      detalhe.push({
        tipo: "tabela", titulo: `Entregas de ${m.nome}`,
        colunas: [{ titulo: "Hora", peso: 0.8 }, { titulo: "Rota", peso: 0.9 }, { titulo: "Pedido", peso: 1.7 }, { titulo: "Cliente", peso: 1.9 }, { titulo: "Bairro", peso: 1.9 }, { titulo: "Pago ao motoboy", peso: 1.2, dinheiro: true }, { titulo: "Valor no iFood", peso: 1.1, dinheiro: true }],
        linhas: linhasEntregas,
      });
    }
    const outros: Celula[][] = [
      ...m.d.reentregas.map((x) => [hora(x.hora), x.papel === "reenvio" ? "Reenvio" : "Retorno do pedido errado", `${x.numero ? `#${x.numero} ` : ""}${x.cliente ?? ""}`.trim(), { c: x.taxaCents }]),
      ...m.d.retornos.map((x) => [hora(x.hora), "Retorno", `${x.numero ? `#${x.numero} · ` : ""}${x.motivo}`, { c: x.valorCents }]),
      ...m.d.extras.map((x) => [hora(x.hora), "Taxa extra", `${x.pedido ? `${x.pedido} · ` : ""}${x.motivo}`, { c: x.valorCents }]),
    ];
    if (outros.length > 0) {
      detalhe.push({ tipo: "tabela", titulo: `Reenvios, retornos e taxas extras de ${m.nome}`, colunas: [{ titulo: "Hora", peso: 0.8 }, { titulo: "Tipo", peso: 1.6 }, { titulo: "Detalhe", peso: 3.5 }, { titulo: "Valor", peso: 1.1, dinheiro: true }], linhas: outros });
    }
  }
  const semMovimento = r.motoboys.filter((m) => !m.dia).map((m) => m.nome);
  if (semMovimento.length > 0) detalhe.push({ tipo: "texto", titulo: "Motoboys sem movimento no dia", paragrafos: [semMovimento.join(", ")] });


  // ---- caixa: foto e valor da abertura e do fechamento ----
  const cx: Secao[] = [];
  const dif = r.fechamentoCaixa?.divergenciaCents ?? 0;
  cx.push({
    tipo: "linhas", titulo: "Caixa do dia",
    linhas: [
      { rotulo: `Abertura do caixa (${hora(r.abertura.quando)})`, valor: { c: r.abertura.cents } },
      ...(r.abertura.esperadoCents != null && r.abertura.esperadoCents !== r.abertura.cents ? [{ rotulo: "  Último fechamento tinha deixado", valor: { c: r.abertura.esperadoCents } }, { rotulo: "  Por que a abertura foi diferente", valor: r.abertura.nota ?? "não informado" }] : []),
      { rotulo: "Entradas e saídas do dia", valor: `entradas ${fmt(g.caixa.entradasCents)} · saídas ${fmt(g.caixa.saidasCents)}` },
      { rotulo: "Esperado no caixa", valor: { c: g.caixa.esperadoCents } },
      { rotulo: r.fechamentoCaixa ? `Fechamento do caixa — contado (${hora(r.fechamentoCaixa.quando)})` : "Fechamento do caixa", valor: r.fechamentoCaixa ? { c: r.fechamentoCaixa.contadoCents } : "ainda não foi fechado", destaque: true },
      ...(r.fechamentoCaixa ? [{ rotulo: "Diferença (contado − esperado)", valor: dif === 0 ? "bateu certinho" : `${fmt(dif)}${r.fechamentoCaixa.motivo ? ` — ${r.fechamentoCaixa.motivo}` : ""}` }] : []),
    ],
  });
  cx.push({
    tipo: "fotos", titulo: "Fotos do caixa (abertura e fechamento)",
    itens: [
      { legenda: `Abertura do caixa · ${fmt(r.abertura.cents)}`, evidenceId: r.abertura.evidenceId },
      ...(r.fechamentoCaixa ? [{ legenda: `Fechamento do caixa · contado ${fmt(r.fechamentoCaixa.contadoCents)} (esperado ${fmt(r.fechamentoCaixa.esperadoCents)})`, evidenceId: r.fechamentoCaixa.evidenceId }] : []),
    ],
  });

  // ---- no fim: quanto cada um fez + ajuda de combustível + total que a loja paga ----
  const fim: Secao[] = [
    {
      tipo: "tabela", titulo: "Quanto cada motoboy fez no dia",
      colunas: [{ titulo: "Motoboy", peso: 1.8 }, { titulo: "Entregas", peso: 0.8 }, { titulo: "iFood", peso: 1.1, dinheiro: true }, { titulo: "Manuais", peso: 1.1, dinheiro: true }, { titulo: "Site próprio", peso: 1.2, dinheiro: true }, { titulo: "Reenvios/retornos", peso: 1.3, dinheiro: true }, { titulo: "Taxas extras", peso: 1.1, dinheiro: true }, { titulo: "Ajuda combustível", peso: 1.3, dinheiro: true }, { titulo: "TOTAL", peso: 1.2, dinheiro: true }],
      linhas: porMotoboy.map((m) => [m.nome, m.ifoodQtd + m.manualQtd + (m.d.fechamento?.siteCount ?? 0), { c: m.ifoodCents }, { c: m.manualCents }, { c: m.d.fechamento?.siteCents ?? 0 }, { c: m.d.calculo.reentregaCents + m.d.calculo.retornoCents }, { c: m.d.calculo.extrasCents }, { c: m.d.calculo.ajudaCombustivelCents }, { c: m.d.totalDiaCents }]),
    },
    {
      tipo: "linhas", titulo: "Total que a loja vai pagar de entregas neste dia",
      linhas: [
        { rotulo: "Entregas (iFood + manuais)", valor: { c: soma((m) => m.ifoodCents + m.manualCents) } },
        { rotulo: "Site próprio", valor: { c: soma((m) => m.d.fechamento?.siteCents ?? 0) } },
        { rotulo: "Reenvios + retornos", valor: { c: soma((m) => m.d.calculo.reentregaCents + m.d.calculo.retornoCents) } },
        { rotulo: "Taxas extras", valor: { c: soma((m) => m.d.calculo.extrasCents) } },
        { rotulo: `Ajuda de combustível (${fmt(AJUDA_COMBUSTIVEL_CENTS)} × ${porMotoboy.filter((m) => m.d.calculo.ajudaCombustivelCents > 0).length} motoboy${porMotoboy.filter((m) => m.d.calculo.ajudaCombustivelCents > 0).length === 1 ? "" : "s"})`, valor: { c: soma((m) => m.d.calculo.ajudaCombustivelCents) } },
        { rotulo: "TOTAL A PAGAR AOS MOTOBOYS NO DIA", valor: { c: totalMotoboys }, destaque: true },
      ],
    },
  ];
  // ---- foto do relatório do site de cada motoboy: prova do que ele fez no site (com a leitura do sistema) ----
  const fotosSite: Secao[] = [];
  const itensSite = porMotoboy.filter((m) => m.d.fechamento?.siteEvidenceId).map((m) => ({
    legenda: `${m.nome} · digitado: ${m.d.fechamento!.siteCount} entregas, ${fmt(m.d.fechamento!.siteCents)}${m.conf ? ` · ${textoConferencia(m.conf)}` : ""}`,
    evidenceId: m.d.fechamento!.siteEvidenceId!,
  }));
  if (itensSite.length > 0) fotosSite.push({ tipo: "fotos", titulo: "Fotos do relatório do site de cada motoboy (prova do que fez no site)", itens: itensSite });
  const semFotoSite = porMotoboy.filter((m) => m.conf?.estado === "SEM_FOTO" && (m.d.fechamento?.siteCount ?? 0) > 0).map((m) => m.nome);
  const diferentes = porMotoboy.filter((m) => m.conf?.estado === "DIFERENTE").map((m) => m.nome);
  if (semFotoSite.length > 0 || diferentes.length > 0) {
    fotosSite.unshift({ tipo: "texto", titulo: "Atenção: relatório do site", paragrafos: [
      ...(diferentes.length > 0 ? [`Valor divergente da foto: ${diferentes.join(", ")}. A atendente deve pedir a correção (com o valor correto e o motivo) em Solicitações, e a Administração aprova ou recusa.`] : []),
      ...(semFotoSite.length > 0 ? [`Fechado sem foto do relatório do site: ${semFotoSite.join(", ")}.`] : []),
    ] });
  }

  // ordem: resumo → caixa → pedidos errados (prejuízo, quem errou, fotos) → o resto → quanto cada um fez → detalhe por motoboy
  const abertura = secoes.splice(0, secoes.length);
  secoes.push(abertura[0], ...cx, ...abertura.slice(1), ...fim, ...fotosSite, ...detalhe);

  return { titulo: "Resumo completo do dia", subtitulo: `Dia ${br(r.dataISO)}`, secoes, nomeArquivo: `resumo-do-dia-${r.dataISO}` };
}
