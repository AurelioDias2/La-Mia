// Monta os Documentos (mensagem / PDF / Excel) a partir dos dados que as telas já mostram.
import type { Documento, Secao } from "@/lib/exportacao";
import type { relatorioMotoboy, relatorioTodosMotoboys } from "@/lib/delivery-relatorio-motoboy";
import type { analisarPeriodo, analisarErros, ErroLinha } from "@/lib/delivery-analises";
import type { resumoGeral } from "@/lib/delivery-fechamento";
import type { resumoPagamentos } from "@/lib/delivery-pagamentos";
import { HUMOR_CLIENTE, RESOLUCAO_RECLAMACAO, TIPOS_ERRO, TIPOS_RECLAMACAO } from "@/lib/delivery-labels";
import type { ReclamacaoLinha } from "@/lib/delivery-reclamacoes";
import { slugArquivo } from "@/lib/exportacao";

const br = (iso: string) => iso.split("-").reverse().join("/");
const periodo = (de: string, ate: string) => (de === ate ? br(de) : `${br(de)} a ${br(ate)}`);
const hora = (d: Date | string) => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const fmt = (c: number | null) => (c == null ? "—" : `R$ ${(c / 100).toFixed(2).replace(".", ",")}`);
/** Reclamações (tabela + prints): onde há print da conversa, a Administração confere se foi bem resolvido. */
function secoesReclamacoes(lista: (ReclamacaoLinha & { data?: string })[]): Secao[] {
  if (lista.length === 0) return [];
  const tipo = (t: string) => (TIPOS_RECLAMACAO as Record<string, string>)[t] ?? t;
  const situacao = (r: ReclamacaoLinha) => (r.respondida ? `${(RESOLUCAO_RECLAMACAO as Record<string, string>)[r.resolucao!]} · ${(HUMOR_CLIENTE as Record<string, string>)[r.humor!]}${r.observacao ? ` — ${r.observacao}` : ""}` : "SEM RESPOSTA ainda");
  const quando = (r: ReclamacaoLinha & { data?: string }) => (r.data ? br(r.data) : hora(r.hora));
  return [
    {
      tipo: "tabela", titulo: `Reclamações (${lista.length})`,
      colunas: [{ titulo: "Quando", peso: 0.9 }, { titulo: "Cliente", peso: 1.4 }, { titulo: "Pedido", peso: 0.8 }, { titulo: "Tipo", peso: 1.6 }, { titulo: "O que o cliente disse", peso: 2.6 }, { titulo: "Situação", peso: 2.4 }],
      linhas: lista.map((r) => [quando(r), r.cliente ?? "", r.pedido ?? "", tipo(r.tipo), r.descricao, situacao(r)]),
    },
    { tipo: "fotos", titulo: "Prints das conversas com os clientes", itens: lista.map((r) => ({ legenda: `${quando(r)} · ${r.cliente ?? "cliente"}${r.pedido ? ` · pedido #${r.pedido}` : ""} · ${tipo(r.tipo)} · ${situacao(r)}`, evidenceId: r.evidenceId })) },
  ];
}

const origem = (o: string) => (o === "IFOOD" ? "iFood" : o === "SITE_PROPRIO" ? "Site próprio" : "Manual");

const tipoErroLabel = (t: string) => (TIPOS_ERRO as Record<string, string>)[t] ?? t;
const plural = (n: number, s: string, p: string) => `${n} ${n === 1 ? s : p}`;

/**
 * Resumo das ocorrências (pedidos errados) pra qualquer relatório: explica em palavras se houve erro, quanto a loja perdeu,
 * quem errou, quais cookies foram errados e traz a foto da comanda do pedido que foi reenviado.
 * Lista no formato de `analisarErros` (do mais novo pro mais antigo ou o contrário — aqui sai do mais antigo pro mais novo).
 */
export function secoesOcorrencias(lista: ErroLinha[], p: { entregas: number; quem?: string }): Secao[] {
  const itens = [...lista].sort((a, b) => a.data.localeCompare(b.data));
  const alvo = p.quem ? ` de ${p.quem}` : "";
  if (itens.length === 0) {
    return [{ tipo: "texto", titulo: "Resumo das ocorrências", paragrafos: [`Nenhum pedido errado registrado no período${alvo} (${plural(p.entregas, "entrega", "entregas")} lançadas no total).`] }];
  }
  const soma = (f: (x: ErroLinha) => number) => itens.reduce((a, x) => a + f(x), 0);
  const prejuizo = soma((x) => x.prejuizoCents);
  const porPessoa = new Map<string, { pessoa: string; setor: string; qtd: number; cents: number }>();
  for (const x of itens) {
    const pessoa = x.envolvido?.trim() || "Não identificado";
    const k = `${pessoa}|${x.setor?.trim() ?? ""}`;
    const v = porPessoa.get(k) ?? { pessoa, setor: x.setor?.trim() || "—", qtd: 0, cents: 0 };
    v.qtd++; v.cents += x.prejuizoCents; porPessoa.set(k, v);
  }
  const tipos = new Map<string, number>();
  for (const x of itens) tipos.set(x.tipoErro, (tipos.get(x.tipoErro) ?? 0) + 1);
  const maiorCausa = Array.from(tipos.entries()).sort((a, b) => b[1] - a[1])[0];
  const pessoas = Array.from(porPessoa.values()).sort((a, b) => b.cents - a.cents);
  const cookies = itens.flatMap((x) => x.produtos);

  const secoes: Secao[] = [
    {
      tipo: "texto", titulo: "Resumo das ocorrências",
      paragrafos: [
        `${plural(itens.length, "pedido errado", "pedidos errados")} no período${alvo}${p.entregas > 0 ? `, de ${plural(p.entregas, "entrega lançada", "entregas lançadas")}` : ""}. Prejuízo da loja: ${fmt(prejuizo)}.`,
        maiorCausa ? `Principal motivo: ${tipoErroLabel(maiorCausa[0])} (${plural(maiorCausa[1], "caso", "casos")}).` : "",
        pessoas[0] && pessoas[0].pessoa !== "Não identificado" ? `Quem mais errou: ${pessoas[0].pessoa}${pessoas[0].setor !== "—" ? ` (${pessoas[0].setor})` : ""} — ${plural(pessoas[0].qtd, "pedido", "pedidos")}, ${fmt(pessoas[0].cents)}.` : "",
        cookies.length > 0 ? `Cookies que foram errados: ${cookies.join(", ")}.` : "",
      ].filter(Boolean),
    },
    {
      tipo: "linhas", titulo: "Quanto a loja perdeu com pedido errado",
      linhas: [
        { rotulo: "Cookies/produtos errados (valor de comanda)", valor: { c: soma((x) => x.produtosCents) } },
        { rotulo: "Reenvios (taxa paga ao motoboy que levou de novo)", valor: { c: soma((x) => x.reentregaCents) } },
        { rotulo: "Retornos", valor: { c: soma((x) => x.retornoCents) } },
        { rotulo: "Outras despesas", valor: { c: soma((x) => x.outrasCents) } },
        { rotulo: "PREJUÍZO TOTAL com pedidos errados", valor: { c: prejuizo }, destaque: true },
      ],
    },
    {
      tipo: "tabela", titulo: "Quem errou o pedido",
      colunas: [{ titulo: "Pessoa", peso: 2 }, { titulo: "Setor", peso: 1.6 }, { titulo: "Pedidos errados", peso: 1 }, { titulo: "Prejuízo", peso: 1.2, dinheiro: true }],
      linhas: pessoas.map((v) => [v.pessoa, v.setor, v.qtd, { c: v.cents }]),
    },
    {
      tipo: "tabela", titulo: "Cada pedido errado",
      colunas: [{ titulo: "Dia", peso: 1 }, { titulo: "Pedido", peso: 1.3 }, { titulo: "Cliente", peso: 1.5 }, { titulo: "Erro", peso: 1.8 }, { titulo: "Cookies errados", peso: 2.2 }, { titulo: "Quem errou", peso: 1.5 }, { titulo: "1ª entrega", peso: 1.1 }, { titulo: "Reenvio por", peso: 1.1 }, { titulo: "Prejuízo", peso: 1.1, dinheiro: true }],
      linhas: itens.map((x) => [br(x.data), `${origem(x.origem)}${x.numero ? ` #${x.numero}` : ""}`, x.cliente ?? "", tipoErroLabel(x.tipoErro), x.produtos.join(", ") || "—", `${x.envolvido ?? "não identificado"}${x.setor ? ` (${x.setor})` : ""}`, x.motoboyOriginal ?? "—", x.motoboyReenvio, { c: x.prejuizoCents }]),
    },
    {
      tipo: "fotos", titulo: "Fotos dos pedidos reenviados (comanda do pedido errado e cookies)",
      itens: itens.map((x) => ({
        legenda: `${br(x.data)} · ${origem(x.origem)}${x.numero ? ` #${x.numero}` : ""} · ${x.cliente ?? "sem nome"} · ${tipoErroLabel(x.tipoErro)} · cookies errados: ${x.produtos.join(", ") || "não informado"} · quem errou: ${x.envolvido ?? "não identificado"}${x.setor ? ` (${x.setor})` : ""} · prejuízo ${fmt(x.prejuizoCents)} (reenvio por ${x.motoboyReenvio}, taxa ${fmt(x.reentregaCents)})`,
        evidenceId: x.evidenceId,
      })),
    },
  ];
  return secoes;
}

type Rel = Awaited<ReturnType<typeof relatorioMotoboy>>;
type Analise = Awaited<ReturnType<typeof analisarPeriodo>>;
type Erros = Awaited<ReturnType<typeof analisarErros>>;
type Geral = Awaited<ReturnType<typeof resumoGeral>>;
type Pagamentos = Awaited<ReturnType<typeof resumoPagamentos>>;

/** Tudo que um motoboy fez no período — pra conferir com ele e pagar. */
export function docRelatorioMotoboy(r: Rel): Documento {
  const t = r.totais;
  const secoes: Secao[] = [];
  const resumo: Extract<Secao, { tipo: "linhas" }> = {
    tipo: "linhas", titulo: "Resumo",
    linhas: [
      { rotulo: "Entregas lançadas", valor: t.entregas },
      { rotulo: "iFood", valor: { c: t.ifoodCents } },
      { rotulo: "Entregas manuais", valor: { c: t.manualCents } },
      { rotulo: `Site próprio (${t.siteQtd} entregas)`, valor: { c: t.siteCents } },
      { rotulo: "Reentregas + retornos", valor: { c: t.reentregaCents + t.retornoCents } },
      { rotulo: "Taxas extras", valor: { c: t.extrasCents } },
      { rotulo: `Ajuda de combustível (${t.diasTrabalhados} dia(s) trabalhado(s) x R$ 20,00)`, valor: { c: t.ajudaCombustivelCents } },
      ...(t.ajusteAdmCents !== 0 ? [{ rotulo: "Ajuste da Administração no total do dia", valor: { c: t.ajusteAdmCents } }] : []),
      { rotulo: "TOTAL que o motoboy fez", valor: { c: t.totalCents }, destaque: true },
      { rotulo: "Passado no cartão (extratos)", valor: { c: t.cartaoCents } },
    ],
  };
  if (t.diasComDivergencia > 0) resumo.linhas.push({ rotulo: `Divergência no valor informado (${t.diasComDivergencia} dia(s))`, valor: { c: t.divergenciaCents } });
  if (r.pagoCents !== null) resumo.linhas.push({ rotulo: "Já pago/adiantado no período", valor: { c: r.pagoCents } });
  secoes.push(resumo);

  if (r.dias.length > 1) secoes.push({ tipo: "barras", titulo: "Total por dia", barras: r.dias.map((d) => ({ rotulo: br(d.data), centavos: d.totalDiaCents })) });

  const entregas: (string | number | { c: number } | null)[][] = [];
  for (const d of r.dias) {
    for (const rota of d.rotas) {
      for (const p of rota.pedidos) entregas.push([br(d.data), hora(p.hora), `Rota ${rota.numero}`, `${origem(p.origem)}${p.numero ? ` #${p.numero}` : ""}`, p.cliente ?? "", p.bairro ?? "", p.status === "CANCELADO" ? "cancelada" : p.jaNoSite ? "já no site" : { c: p.lojaCents ?? 0 }]);
    }
    for (const p of d.soltos) entregas.push([br(d.data), hora(p.hora), "—", `${origem(p.origem)}${p.numero ? ` #${p.numero}` : ""}`, p.cliente ?? "", p.bairro ?? "", p.status === "CANCELADO" ? "cancelada" : p.jaNoSite ? "já no site" : { c: p.lojaCents ?? 0 }]);
  }
  secoes.push({
    tipo: "tabela", titulo: "Entregas lançadas",
    colunas: [{ titulo: "Dia", peso: 1.1 }, { titulo: "Hora", peso: 0.8 }, { titulo: "Rota", peso: 0.9 }, { titulo: "Pedido", peso: 1.8 }, { titulo: "Cliente", peso: 2 }, { titulo: "Bairro", peso: 2 }, { titulo: "Valor", peso: 1.1, dinheiro: true }],
    linhas: entregas,
  });

  const extras: (string | number | { c: number } | null)[][] = [];
  for (const d of r.dias) {
    for (const x of d.reentregas) extras.push([br(d.data), x.papel === "reenvio" ? "Reenvio" : "Retorno", `${x.numero ? `#${x.numero} ` : ""}${x.cliente ?? ""}`.trim(), { c: x.taxaCents }]);
    for (const x of d.retornos) extras.push([br(d.data), "Retorno", `${x.numero ? `#${x.numero} ` : ""}${x.motivo}`.trim(), { c: x.valorCents }]);
    for (const x of d.extras) extras.push([br(d.data), "Taxa extra", `${x.pedido ? `${x.pedido} · ` : ""}${x.motivo}`, { c: x.valorCents }]);
  }
  if (extras.length > 0) secoes.push({ tipo: "tabela", titulo: "Reenvios, retornos e taxas extras", colunas: [{ titulo: "Dia", peso: 1 }, { titulo: "Tipo", peso: 1.2 }, { titulo: "Detalhe", peso: 4 }, { titulo: "Valor", peso: 1.2, dinheiro: true }], linhas: extras });

  const fech = r.dias.filter((d) => d.fechamento);
  if (fech.length > 0) {
    secoes.push({
      tipo: "tabela", titulo: "Fechamentos do dia",
      colunas: [{ titulo: "Dia", peso: 1 }, { titulo: "Site", peso: 0.7 }, { titulo: "Site (R$)", peso: 1.2, dinheiro: true }, { titulo: "Cartão", peso: 1.2, dinheiro: true }, { titulo: "Sistema", peso: 1.2, dinheiro: true }, { titulo: "Informou", peso: 1.2, dinheiro: true }, { titulo: "Diferença", peso: 1.2, dinheiro: true }, { titulo: "Motivo", peso: 2.4 }],
      linhas: fech.map((d) => [br(d.data), d.fechamento!.siteCount, { c: d.fechamento!.siteCents }, { c: d.fechamento!.cartaoCents }, { c: d.totalDiaCents }, { c: d.fechamento!.informadoCents }, { c: d.fechamento!.divergenciaCents }, d.fechamento!.motivo ?? ""]),
    });
  }
  const analisar: { legenda: string; evidenceId: string }[] = [];
  const errados: { legenda: string; evidenceId: string }[] = [];
  for (const d of r.dias) {
    for (const p of [...d.rotas.flatMap((x) => x.pedidos), ...d.soltos]) {
      if (p.status === "ATIVO" && p.motivos.some((m) => ["TAXA_DIFERENTE_DA_TABELA", "BAIRRO_NAO_CADASTRADO", "TAXA_PROVISORIA"].includes(m))) {
        analisar.push({ legenda: `${br(d.data)} · ${p.numero ? `#${p.numero} · ` : ""}${p.cliente ?? "sem nome"} · ${p.bairro ?? ""} · pago ${fmt(p.lojaCents)}${p.ifoodCents != null ? ` · foto do iFood ${fmt(p.ifoodCents)}` : ""}`, evidenceId: p.evidenceId });
      }
    }
    for (const x of d.reentregas) errados.push({ legenda: `${br(d.data)} · ${x.papel === "reenvio" ? "Reenvio" : "Retorno"}${x.numero ? ` #${x.numero}` : ""}${x.cliente ? ` · ${x.cliente}` : ""} · taxa ${fmt(x.taxaCents)}`, evidenceId: x.evidenceId });
  }
  if (analisar.length > 0) secoes.push({ tipo: "fotos", titulo: "Fotos dos valores para analisar", itens: analisar });
  if (errados.length > 0 && r.ocorrencias.length === 0) secoes.push({ tipo: "fotos", titulo: "Fotos dos retornos", itens: errados });
  secoes.push(...secoesOcorrencias(r.ocorrencias, { entregas: r.entregasNoPeriodo, quem: r.motoboy.nome }));

  const ajustados = r.dias.filter((d) => d.ajusteAdm);
  if (ajustados.length > 0) {
    secoes.push({
      tipo: "tabela", titulo: "Dias com valor ajustado pela Administração",
      colunas: [{ titulo: "Dia", peso: 1 }, { titulo: "Sistema calculou", peso: 1.3, dinheiro: true }, { titulo: "Ajuste", peso: 1.1, dinheiro: true }, { titulo: "Total do dia", peso: 1.2, dinheiro: true }, { titulo: "Motivo", peso: 3 }],
      linhas: ajustados.map((d) => [br(d.data), { c: d.totalBaseCents }, { c: d.ajusteAdm!.deltaCents }, { c: d.totalDiaCents }, d.ajusteAdm!.motivo]),
    });
  }
  const semFech = r.dias.filter((d) => d.semFechamento).map((d) => br(d.data));
  if (semFech.length > 0) secoes.push({ tipo: "texto", titulo: "Atenção", paragrafos: [`Dias sem o fechamento do motoboy (site próprio e extrato ainda não entraram na conta): ${semFech.join(", ")}.`] });

  if (r.pagamentos && r.pagamentos.length > 0) {
    secoes.push({ tipo: "tabela", titulo: "Pagamentos no período", colunas: [{ titulo: "Tipo", peso: 1.4 }, { titulo: "Forma", peso: 1 }, { titulo: "Período", peso: 2 }, { titulo: "Situação", peso: 1 }, { titulo: "Valor", peso: 1.2, dinheiro: true }],
      linhas: r.pagamentos.map((p) => [p.tipo === "PAGAMENTO" ? "Pagamento" : "Adiantamento", p.forma === "PIX" ? "Pix" : "Dinheiro", periodo(p.de, p.ate), p.status === "ESTORNADO" ? "estornado" : "ok", { c: p.valorCents }]) });
  }
  return { titulo: `Relatório do motoboy: ${r.motoboy.nome}`, subtitulo: `Período: ${periodo(r.de, r.ate)}`, secoes, nomeArquivo: `relatorio-${slugArquivo(r.motoboy.nome)}-${r.de}${r.de === r.ate ? "" : `-a-${r.ate}`}` };
}

type Todos = Awaited<ReturnType<typeof relatorioTodosMotoboys>>;

/** Todos os motoboys escolhidos de uma vez: resumo lado a lado e, depois, o relatório completo de CADA um, separado. */
export function docRelatorioTodosMotoboys(t: Todos): Documento {
  const secoes: Secao[] = [];
  if (t.relatorios.length === 0) {
    secoes.push({ tipo: "texto", titulo: "Resumo", paragrafos: ["Nenhum motoboy teve atividade lançada nesse período."] });
  } else {
    secoes.push({
      tipo: "linhas", titulo: "Quanto cada motoboy fez no período",
      linhas: [
        ...t.relatorios.map((r) => ({ rotulo: `${r.motoboy.nome} (${r.totais.entregas} entrega${r.totais.entregas === 1 ? "" : "s"}, ${r.totais.diasTrabalhados} dia${r.totais.diasTrabalhados === 1 ? "" : "s"})`, valor: { c: r.totais.totalCents } })),
        { rotulo: "TOTAL GERAL", valor: { c: t.totais.totalCents }, destaque: true },
      ],
    });
    secoes.push({
      tipo: "tabela", titulo: "Lado a lado",
      colunas: [{ titulo: "Motoboy", peso: 2 }, { titulo: "Dias", peso: 0.6 }, { titulo: "Entregas", peso: 0.9 }, { titulo: "iFood + manuais", peso: 1.3, dinheiro: true }, { titulo: "Site", peso: 1.1, dinheiro: true }, { titulo: "Reent.+ret.", peso: 1.2, dinheiro: true }, { titulo: "Extras", peso: 1, dinheiro: true }, { titulo: "Combust.", peso: 1, dinheiro: true }, { titulo: "TOTAL", peso: 1.3, dinheiro: true }],
      linhas: [
        ...t.relatorios.map((r) => [r.motoboy.nome, r.totais.diasTrabalhados, r.totais.entregas, { c: r.totais.ifoodCents + r.totais.manualCents }, { c: r.totais.siteCents }, { c: r.totais.reentregaCents + r.totais.retornoCents }, { c: r.totais.extrasCents }, { c: r.totais.ajudaCombustivelCents }, { c: r.totais.totalCents }]),
        ["TOTAL GERAL", "", t.totais.entregas, { c: t.totais.ifoodCents + t.totais.manualCents }, { c: t.totais.siteCents }, { c: t.totais.reentregaCents + t.totais.retornoCents }, { c: t.totais.extrasCents }, { c: t.totais.ajudaCombustivelCents }, { c: t.totais.totalCents }],
      ],
    });
    secoes.push({ tipo: "barras", titulo: "Total por motoboy", barras: t.relatorios.map((r) => ({ rotulo: r.motoboy.nome, centavos: r.totais.totalCents })) });
    for (const r of t.relatorios) {
      for (const s of docRelatorioMotoboy(r).secoes) secoes.push({ ...s, titulo: `${r.motoboy.nome} — ${s.titulo ?? "Detalhes"}` });
    }
  }
  return { titulo: "Relatório de todos os motoboys", subtitulo: `Período: ${periodo(t.de, t.ate)}`, secoes, nomeArquivo: `relatorio-todos-motoboys-${t.de}${t.de === t.ate ? "" : `-a-${t.ate}`}` };
}

/** Todos os motoboys no período + pedidos errados e prejuízo. */
export function docAnalisePeriodo(a: Analise, e: Erros, reclamacoes: (ReclamacaoLinha & { data?: string })[] = []): Documento {
  const t = a.totais;
  const secoes: Secao[] = [
    {
      tipo: "linhas", titulo: "Total do período — todos os motoboys",
      linhas: [
        { rotulo: "Entregas do site próprio (fechamentos)", valor: { c: t.sitePropriaCents } },
        { rotulo: "Taxas das entregas (valor da loja)", valor: { c: t.taxasInternasCents } },
        { rotulo: "Reentregas", valor: { c: t.reentregaCents } },
        { rotulo: "Retornos", valor: { c: t.retornoCents } },
        { rotulo: "Taxas extras", valor: { c: t.extrasCents } },
        { rotulo: "Ajuda de combustível (dias trabalhados)", valor: { c: t.ajudaCombustivelCents } },
        ...(t.ajusteAdmCents !== 0 ? [{ rotulo: "Ajustes da Administração nos totais dos dias", valor: { c: t.ajusteAdmCents } }] : []),
        { rotulo: "TOTAL pros motoboys", valor: { c: t.totalCents }, destaque: true },
        { rotulo: "Passado no cartão (extratos)", valor: { c: t.cartaoCents } },
        { rotulo: `Taxas digitadas na mão (${t.taxasManuaisQtd})`, valor: { c: t.taxasManuaisCents } },
      ],
    },
  ];
  if (a.motoboys.length > 0) secoes.push({ tipo: "barras", titulo: "Total por motoboy", barras: a.motoboys.map((m) => ({ rotulo: m.nome, centavos: m.totalCents })) });
  if (a.porDia.length > 1) secoes.push({ tipo: "barras", titulo: "Total por dia", barras: a.porDia.map((d) => ({ rotulo: br(d.data), centavos: d.totalCents })) });
  secoes.push({
    tipo: "tabela", titulo: "Por motoboy",
    colunas: [{ titulo: "Motoboy", peso: 2 }, { titulo: "Dias", peso: 0.6 }, { titulo: "iFood", peso: 0.7 }, { titulo: "Manuais", peso: 0.8 }, { titulo: "Site", peso: 1.1, dinheiro: true }, { titulo: "Taxas", peso: 1.1, dinheiro: true }, { titulo: "Reent.+ret.", peso: 1.2, dinheiro: true }, { titulo: "Extras", peso: 1, dinheiro: true }, { titulo: "Combust.", peso: 1, dinheiro: true }, { titulo: "TOTAL", peso: 1.2, dinheiro: true }],
    linhas: a.motoboys.map((m) => [m.nome, m.dias, m.ifood, m.manuais, { c: m.sitePropriaCents }, { c: m.taxasInternasCents }, { c: m.reentregaCents + m.retornoCents }, { c: m.extrasCents }, { c: m.ajudaCombustivelCents }, { c: m.totalCents }]),
  });

  secoes.push(...secoesOcorrencias(e.lista, { entregas: e.totais.entregasNoPeriodo }));
  if (e.insights.length > 0) secoes.push({ tipo: "texto", titulo: "O que o sistema percebeu", paragrafos: e.insights });
  if (e.porTipo.length > 0) secoes.push({ tipo: "barras", titulo: "Prejuízo por tipo de erro", barras: e.porTipo.map((g) => ({ rotulo: tipoErroLabel(g.chave), centavos: g.prejuizoCents })) });
  if (a.taxasManuais.length > 0) {
    secoes.push({
      tipo: "tabela", titulo: "Taxas digitadas na mão (para avaliar)",
      colunas: [{ titulo: "Dia", peso: 1 }, { titulo: "Motoboy", peso: 1.5 }, { titulo: "Bairro", peso: 2 }, { titulo: "Pedido", peso: 1 }, { titulo: "Valor", peso: 1, dinheiro: true }, { titulo: "Tabela", peso: 1, dinheiro: true }],
      linhas: a.taxasManuais.map((x) => [br(x.data), x.motoboyNome, x.bairro ?? "", x.numero ?? "", { c: x.valorCents ?? 0 }, x.tabelaCents != null ? { c: x.tabelaCents } : "—"]),
    });
  }
  if (a.taxasManuais.length > 0) {
    secoes.push({
      tipo: "fotos", titulo: "Fotos dos valores para analisar",
      itens: a.taxasManuais.map((x) => ({ legenda: `${br(x.data)} · ${x.motoboyNome} · ${x.bairro ?? ""}${x.numero ? ` · #${x.numero}` : ""} · pago ${fmt(x.valorCents)} · tabela ${x.tabelaCents != null ? fmt(x.tabelaCents) : "não tem"}${x.ifoodCents != null ? ` · foto do iFood ${fmt(x.ifoodCents)}` : ""}`, evidenceId: x.evidenceId })),
    });
  }
  secoes.push(...secoesReclamacoes(reclamacoes));
  return { titulo: "Análise dos motoboys", subtitulo: `Período: ${periodo(a.de, a.ate)} · ${a.expedientes} expediente(s)`, secoes, nomeArquivo: `analise-motoboys-${a.de}${a.de === a.ate ? "" : `-a-${a.ate}`}` };
}

/** Fechamento do dia (hoje): quem fechou, valores, caixa e pendências. */
export function docFechamentoDia(g: Geral, dataISO: string): Documento {
  const secoes: Secao[] = [
    {
      tipo: "linhas", titulo: "Resumo do dia",
      linhas: [
        { rotulo: "Total calculado (motoboys fechados)", valor: { c: g.totais.calculadoCents }, destaque: true },
        { rotulo: "Ajuda de combustível (R$ 20,00 por motoboy, já no total)", valor: { c: g.totais.ajudaCombustivelCents } },
        { rotulo: "Informado pelos motoboys", valor: { c: g.totais.informadoCents } },
        { rotulo: "Divergência total", valor: { c: g.totais.divergenciaCents } },
        { rotulo: "Passado no cartão (extratos)", valor: { c: g.totais.cartaoCents } },
        { rotulo: "Dinheiro entregue no fechamento", valor: { c: g.totais.dinheiroEntregueCents } },
        { rotulo: "Caixa esperado", valor: { c: g.caixa.esperadoCents } },
        { rotulo: "Caixa", valor: g.caixa.fechado ? `Fechado${g.caixa.divergenciaCents ? ` (divergência ${g.caixa.divergenciaCents / 100})` : ""}` : "Aberto" },
        { rotulo: "Saídas que não são troco", valor: `${g.saidasExcepcionais.qtd}` },
      ],
    },
    {
      tipo: "tabela", titulo: "Motoboys",
      colunas: [{ titulo: "Motoboy", peso: 2 }, { titulo: "Situação", peso: 1.2 }, { titulo: "Sistema", peso: 1.2, dinheiro: true }, { titulo: "Informou", peso: 1.2, dinheiro: true }, { titulo: "Diferença", peso: 1.2, dinheiro: true }, { titulo: "Site", peso: 1.1, dinheiro: true }, { titulo: "Cartão", peso: 1.1, dinheiro: true }],
      linhas: g.motoboys.map((m) => [m.nome, m.fechamento ? "fechado" : "em aberto", { c: m.fechamento?.calculatedCents ?? 0 }, { c: m.fechamento?.reportedCents ?? 0 }, { c: m.fechamento?.divergenceCents ?? 0 }, { c: m.fechamento?.siteFeesCents ?? 0 }, { c: m.fechamento?.cardTotalCents ?? 0 }]),
    },
  ];
  if (g.valoresParaAnalisar.length > 0) {
    secoes.push({
      tipo: "tabela", titulo: "Valores para analisar (fora da tabela ou diferentes dela)",
      colunas: [{ titulo: "Pedido", peso: 1 }, { titulo: "Cliente", peso: 1.6 }, { titulo: "Bairro", peso: 1.8 }, { titulo: "Motoboy", peso: 1.2 }, { titulo: "Pago", peso: 1, dinheiro: true }, { titulo: "Tabela", peso: 1, dinheiro: true }, { titulo: "Motivo", peso: 2 }],
      linhas: g.valoresParaAnalisar.map((v) => [v.numero ?? "", v.cliente ?? "", v.bairro ?? "", v.motoboy, { c: v.pagoCents ?? 0 }, v.tabelaCents != null ? { c: v.tabelaCents } : "—", `${v.motivo}${v.conferido ? " (conferido)" : ""}`]),
    });
  }
  if (g.errosDoDia.length > 0) {
    secoes.push({
      tipo: "tabela", titulo: `Pedidos errados do dia (prejuízo ${(g.errosDoDia.reduce((a, e) => a + e.prejuizoCents, 0) / 100).toFixed(2).replace(".", ",")})`,
      colunas: [{ titulo: "Pedido", peso: 1 }, { titulo: "Cliente", peso: 1.6 }, { titulo: "Reenvio por", peso: 1.3 }, { titulo: "Cookies", peso: 0.8 }, { titulo: "Quem errou", peso: 1.6 }, { titulo: "Taxa", peso: 1, dinheiro: true }, { titulo: "Prejuízo", peso: 1.1, dinheiro: true }],
      linhas: g.errosDoDia.map((e) => [e.numero ?? "", e.cliente ?? "", e.motoboyReenvio, e.qtdCookies, e.quemErrou ?? "não identificado", { c: e.taxaCents }, { c: e.prejuizoCents }]),
    });
  }
  if (g.valoresParaAnalisar.length > 0) {
    secoes.push({
      tipo: "fotos", titulo: "Fotos dos valores para analisar",
      itens: g.valoresParaAnalisar.map((v) => ({ legenda: `${v.numero ? `#${v.numero} · ` : ""}${v.cliente ?? "sem nome"} · ${v.bairro ?? ""} · ${v.motoboy} · pago ${fmt(v.pagoCents)} · tabela ${v.tabelaCents != null ? fmt(v.tabelaCents) : "não tem"}${v.fotoIfoodCents != null ? ` · foto do iFood ${fmt(v.fotoIfoodCents)}` : ""} — ${v.motivo}`, evidenceId: v.evidenceId })),
    });
  }
  if (g.errosDoDia.length > 0) {
    secoes.push({
      tipo: "fotos", titulo: "Fotos dos pedidos errados",
      itens: g.errosDoDia.map((e) => ({ legenda: `${e.numero ? `#${e.numero} · ` : ""}${e.cliente ?? "sem nome"} · ${e.qtdCookies} cookie(s) · reenvio ${e.motoboyReenvio} · taxa ${fmt(e.taxaCents)} · prejuízo ${fmt(e.prejuizoCents)} · quem errou: ${e.quemErrou ?? "não identificado"}`, evidenceId: e.evidenceId })),
    });
  }
  secoes.push(...secoesReclamacoes(g.reclamacoes));
  const pend: string[] = [...g.encerramento.pendencias];
  if (g.pendencias.pedidos + g.pendencias.ocorrencias > 0) pend.push(`${g.pendencias.pedidos} entrega(s) e ${g.pendencias.ocorrencias} ocorrência(s) aguardando conferência da Administração.`);
  if (pend.length > 0) secoes.push({ tipo: "texto", titulo: "Pendências", paragrafos: pend });
  return { titulo: "Fechamento do dia", subtitulo: `Dia ${br(dataISO)}`, secoes, nomeArquivo: `fechamento-${dataISO}` };
}

/** Quanto cada motoboy tem a receber no ciclo. */
export function docPagamentos(p: Pagamentos): Documento {
  const total = p.motoboys.reduce((a, m) => a + m.saldoCents, 0);
  return {
    titulo: "Pagamentos dos motoboys", subtitulo: `Período: ${periodo(p.de, p.ate)}`, nomeArquivo: `pagamentos-${p.de}-a-${p.ate}`,
    secoes: [
      { tipo: "linhas", titulo: "Resumo", linhas: [{ rotulo: "Ganho total no período", valor: { c: p.motoboys.reduce((a, m) => a + m.ganhoCents, 0) } }, { rotulo: "Já pago", valor: { c: p.motoboys.reduce((a, m) => a + m.pagoCents, 0) } }, { rotulo: "Adiantado", valor: { c: p.motoboys.reduce((a, m) => a + m.adiantadoCents, 0) } }, { rotulo: "A PAGAR (saldo)", valor: { c: total }, destaque: true }] },
      { tipo: "barras", titulo: "Saldo a pagar por motoboy", barras: p.motoboys.filter((m) => m.saldoCents !== 0).map((m) => ({ rotulo: m.nome, centavos: m.saldoCents })) },
      {
        tipo: "tabela", titulo: "Por motoboy",
        colunas: [{ titulo: "Motoboy", peso: 2 }, { titulo: "Situação", peso: 1.2 }, { titulo: "Ganho", peso: 1.2, dinheiro: true }, { titulo: "Pago", peso: 1.2, dinheiro: true }, { titulo: "Adiantado", peso: 1.2, dinheiro: true }, { titulo: "Saldo", peso: 1.2, dinheiro: true }],
        linhas: p.motoboys.map((m) => [m.nome, m.ganhoCents === 0 && m.pagoCents + m.adiantadoCents === 0 ? "sem entregas" : m.situacao === "PAGO" ? "pago" : m.situacao === "PARCIAL" ? "parcial" : "a pagar", { c: m.ganhoCents }, { c: m.pagoCents }, { c: m.adiantadoCents }, { c: m.saldoCents }]),
      },
    ],
  };
}

