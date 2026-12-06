import { describe, expect, it } from "vitest";
import { CONFIG_PADRAO, ajustarHorario, descreverJanela, entradaMinima, horariosPermitidos, msgHorario, proximasDatasLivres, validarAgendamento, type ConfigRegras } from "../lib/enc-regras";
import { COMBOS_PADRAO, COMPONENTES_PADRAO, COOKIE65_PADRAO, MINI_PADRAO, PRECOS_COOKAO_PADRAO } from "../lib/enc-cardapio-padrao";
import { calcularItens, type Catalogo } from "../lib/enc-preco";
import { resumoFinanceiro } from "../lib/enc-financeiro";
import { lerFormulario, lerFormularioPorRegras, montarRascunho } from "../lib/enc-leitura";
import { dataDeIso, lerHorario, normalizarTelefone } from "../lib/enc-tempo";
import { sortearPalavraChave } from "../lib/enc-palavra-chave";
import { MODELOS_MENSAGEM, mensagemConfirmacao, mensagemProducao, mensagemRegistro, resumoDeProducao, textoCronograma, type PedidoMsg } from "../lib/enc-mensagens";

// cardápio em memória, montado a partir do cardápio padrão (ids = nomes, para os testes ficarem legíveis)
const cat: Catalogo = {
  fruitAddonCents: 4000,
  componentes: COMPONENTES_PADRAO.map((c) => ({ id: `${c.role}:${c.name}`, ...c })),
  combos: COMBOS_PADRAO.map(([name, massa, recheio]) => ({ id: name, name, massaId: `MASSA:${massa}`, recheioId: `RECHEIO:${recheio}` })),
  precosCookao: PRECOS_COOKAO_PADRAO.map((p) => ({ ...p })),
  saboresUnit: [
    ...MINI_PADRAO.sabores.map(([name, unitPriceCents]) => ({ id: `MINI:${name}`, kind: "MINI" as const, productName: MINI_PADRAO.name, name, unitPriceCents, minUnits: 30, minPerFlavor: 10 })),
    ...COOKIE65_PADRAO.sabores.map(([name, unitPriceCents]) => ({ id: `C65:${name}`, kind: "COOKIE65" as const, productName: COOKIE65_PADRAO.name, name, unitPriceCents, minUnits: 30, minPerFlavor: 10 })),
  ],
};
// ids do COOKIE65 usam outro prefixo; ajusta o "saborId" nos testes
const c65 = (n: string) => `C65:${n}`;
const mini = (n: string) => `MINI:${n}`;

const HOJE = dataDeIso("2026-12-01");

describe("regras de data e horário", () => {
  it("domingo é bloqueado e a mensagem é a combinada", () => {
    const v = validarAgendamento(CONFIG_PADRAO, { data: dataDeIso("2026-12-13"), minutos: 900, hoje: HOJE });
    expect(v.map((x) => x.regra)).toEqual(["DOMINGO"]);
    expect(v[0].mensagem).toBe("Não realizamos encomendas aos domingos. Selecione outra data ou solicite autorização administrativa.");
  });
  it("horário antes das 12h ou depois das 19h30 é AJUSTADO para o limite (sem pedir autorização); 12h e 19h30 passam", () => {
    const d = dataDeIso("2026-12-12"); // sábado
    expect(ajustarHorario(CONFIG_PADRAO, d, 11 * 60 + 59)).toEqual({ minutos: 720, ajustado: true, de: 719 });
    expect(ajustarHorario(CONFIG_PADRAO, d, 11 * 60)).toEqual({ minutos: 720, ajustado: true, de: 660 });
    expect(ajustarHorario(CONFIG_PADRAO, d, 19 * 60 + 31)).toEqual({ minutos: 1170, ajustado: true, de: 1171 });
    expect(ajustarHorario(CONFIG_PADRAO, d, 12 * 60).ajustado).toBe(false);
    expect(ajustarHorario(CONFIG_PADRAO, d, 19 * 60 + 30).ajustado).toBe(false);
    expect(ajustarHorario(CONFIG_PADRAO, d, null).ajustado).toBe(false);
    // horário fora da janela não gera violação (vira aviso ao atendente)
    expect(validarAgendamento(CONFIG_PADRAO, { data: d, minutos: 11 * 60, hoje: HOJE })).toEqual([]);
    expect(validarAgendamento(CONFIG_PADRAO, { data: d, minutos: 20 * 60, hoje: HOJE })).toEqual([]);
  });
  it("mensagem de horário fora da janela é a combinada, montada a partir da configuração", () => {
    expect(msgHorario(CONFIG_PADRAO)).toBe("Horário indisponível. As retiradas de encomendas são realizadas de segunda-feira a sábado, das 12h às 19h30.");
    const cfg: ConfigRegras = { ...CONFIG_PADRAO, horarios: CONFIG_PADRAO.horarios.map((h, i) => (i === 6 ? { ...h, closeMin: 17 * 60 } : h)) };
    expect(descreverJanela(cfg)).toContain("horários variam");
  });
  it("antecedência: aceita até 1 dia antes; no mesmo dia e com mais de 6 meses pede autorização; data bloqueada informa o motivo", () => {
    expect(validarAgendamento(CONFIG_PADRAO, { data: dataDeIso("2026-12-01"), minutos: 900, hoje: HOJE }).map((x) => x.regra)).toEqual(["ANTECEDENCIA"]);
    expect(validarAgendamento(CONFIG_PADRAO, { data: dataDeIso("2026-12-02"), minutos: 900, hoje: HOJE })).toEqual([]);
    expect(validarAgendamento(CONFIG_PADRAO, { data: dataDeIso("2027-07-01"), minutos: 900, hoje: HOJE }).map((x) => x.regra)).toEqual(["ANTECEDENCIA"]);
    const cfg = { ...CONFIG_PADRAO, bloqueadas: { "2026-12-24": "devido às encomendas de Natal" } };
    const v = validarAgendamento(cfg, { data: dataDeIso("2026-12-24"), minutos: 900, hoje: HOJE });
    expect(v.map((x) => x.regra)).toContain("DATA_BLOQUEADA");
    expect(v[0].mensagem).toContain("devido às encomendas de Natal");
  });
  it("próximas datas livres pulam domingo e datas bloqueadas", () => {
    const cfg = { ...CONFIG_PADRAO, bloqueadas: { "2026-12-20": "Natal", "2026-12-21": "Natal", "2026-12-22": "Natal", "2026-12-23": "Natal", "2026-12-24": "Natal" } };
    const livres = proximasDatasLivres(cfg, dataDeIso("2026-12-19"), 3, dataDeIso("2026-12-20")).map((d) => d.toISOString().slice(0, 10));
    expect(livres).toEqual(["2026-12-25", "2026-12-26", "2026-12-28"]); // 27/12 é domingo
    expect(proximasDatasLivres(CONFIG_PADRAO, dataDeIso("2026-12-04"), 2).map((d) => d.toISOString().slice(0, 10))).toEqual(["2026-12-05", "2026-12-07"]);
  });
  it("lista de horários permitidos vai de 12h a 19h30 de meia em meia hora", () => {
    const h = horariosPermitidos(CONFIG_PADRAO, dataDeIso("2026-12-12"));
    expect(h[0]).toBe(720);
    expect(h[h.length - 1]).toBe(1170);
    expect(h).toHaveLength(16);
    expect(horariosPermitidos(CONFIG_PADRAO, dataDeIso("2026-12-13"))).toEqual([]);
  });
  it("entrada mínima de 50% arredonda para cima", () => {
    expect(entradaMinima(26000, 50)).toBe(13000);
    expect(entradaMinima(18001, 50)).toBe(9001);
  });
});

describe("preço pelo cardápio", () => {
  const cook = (sizeCm: number, massa: string, recheio: string, fruits = false) => ({ kind: "COOKAO" as const, sizeCm, massaId: `MASSA:${massa}`, recheioId: `RECHEIO:${recheio}`, fruits });
  it("cookão tradicional 20 cm = R$ 260 e entrada R$ 130", () => {
    const r = calcularItens(cat, [cook(20, "Tradicional", "Brigadeiro")]);
    expect(r.erros).toEqual([]);
    expect(r.totalCents).toBe(26000);
    expect(entradaMinima(r.totalCents, 50)).toBe(13000);
  });
  it("componente mais caro define a categoria: Red Velvet com Nutella 20 cm é especial, R$ 300", () => {
    const r = calcularItens(cat, [cook(20, "Red Velvet", "Nutella")]);
    expect(r.linhas[0].category).toBe("ESPECIAL");
    expect(r.totalCents).toBe(30000);
  });
  it("frutas só quando marcado Sim: + R$ 40", () => {
    expect(calcularItens(cat, [cook(25, "Tradicional", "Ninho", true)]).totalCents).toBe(34000);
    expect(calcularItens(cat, [cook(25, "Tradicional", "Ninho", false)]).totalCents).toBe(30000);
    expect(calcularItens(cat, [cook(25, "Pistache", "Pink Lemon")]).totalCents).toBe(33000);
  });
  it("100 mini cookies (30/40/30) = R$ 180 e entrada R$ 90", () => {
    const r = calcularItens(cat, [{ kind: "MINI", sabores: [{ saborId: mini("Tradicional"), quantity: 30 }, { saborId: mini("Triplo Chocolate"), quantity: 40 }, { saborId: mini("Red Velvet"), quantity: 30 }], quantidadeTotalInformada: 100 }]);
    expect(r.erros).toEqual([]);
    expect(r.totalCents).toBe(18000);
    expect(entradaMinima(r.totalCents, 50)).toBe(9000);
  });
  it("cookies de 65 g: preço por sabor (10 + 10 + 10 = R$ 330) e entrada R$ 165", () => {
    const r = calcularItens(cat, [{ kind: "COOKIE65", sabores: [{ saborId: c65("Tradicional"), quantity: 10 }, { saborId: c65("Nutella"), quantity: 10 }, { saborId: c65("Pistache Puro"), quantity: 10 }] }]);
    expect(r.erros).toEqual([]);
    expect(r.totalCents).toBe(33000);
    expect(entradaMinima(r.totalCents, 50)).toBe(16500);
  });
  it("mínimo de 30 no total e de 10 por sabor, e a soma precisa bater com o total informado", () => {
    const a = calcularItens(cat, [{ kind: "MINI", sabores: [{ saborId: mini("Tradicional"), quantity: 20 }, { saborId: mini("Red Velvet"), quantity: 5 }] }]);
    expect(a.erros.join(" ")).toMatch(/mínimo de mini cookies de 10 g: 30/i);
    expect(a.erros.join(" ")).toMatch(/Red Velvet: mínimo de 10/);
    const b = calcularItens(cat, [{ kind: "MINI", sabores: [{ saborId: mini("Tradicional"), quantity: 30 }], quantidadeTotalInformada: 40 }]);
    expect(b.erros.join(" ")).toMatch(/não bate/);
  });
  it("preço congelado: mudar o cardápio depois não altera o resultado já calculado", () => {
    const r = calcularItens(cat, [cook(20, "Tradicional", "Ninho")]);
    const outro = { ...cat, precosCookao: cat.precosCookao.map((p) => ({ ...p, priceCents: p.priceCents + 5000 })) };
    expect(calcularItens(outro, [cook(20, "Tradicional", "Ninho")]).totalCents).toBe(31000);
    expect(r.totalCents).toBe(26000); // o pedido guarda unitPriceCents/totalCents
  });
});

describe("financeiro", () => {
  const p = (state: any, amountCents: number, extra: any = {}) => ({ state, isRefund: false, amountCents, confirmedCents: null, ...extra });
  it("exemplo: total 260, entrada 130, confirmado 130 => falta cobrar 130", () => {
    const f = resumoFinanceiro({ totalCents: 26000, depositPercent: 50 }, [p("CONFIRMADO", 13000)]);
    expect(f.entradaMinimaCents).toBe(13000);
    expect(f.confirmadoCents).toBe(13000);
    expect(f.saldoCents).toBe(13000);
    expect(f.entradaOk).toBe(true);
    expect(f.situacao).toBe("ENTRADA_CONFIRMADA");
  });
  it("comprovante não confirmado NUNCA soma ao pago", () => {
    const f = resumoFinanceiro({ totalCents: 26000, depositPercent: 50 }, [p("RECEBIDO", 13000), p("AGUARDANDO_BANCO", 5000)]);
    expect(f.confirmadoCents).toBe(0);
    expect(f.informadoNaoConfirmadoCents).toBe(18000);
    expect(f.entradaFaltanteCents).toBe(13000);
    expect(f.temComprovanteEmConferencia).toBe(true);
    expect(f.situacao).toBe("AGUARDANDO_CONFERENCIA");
  });
  it("estorno confirmado reduz o total; excesso vira revisão; quitado", () => {
    expect(resumoFinanceiro({ totalCents: 26000, depositPercent: 50 }, [p("CONFIRMADO", 26000), p("CONFIRMADO", 6000, { isRefund: true })]).confirmadoCents).toBe(20000);
    const ex = resumoFinanceiro({ totalCents: 26000, depositPercent: 50 }, [p("CONFIRMADO", 30000)]);
    expect(ex.excessoCents).toBe(4000);
    expect(ex.saldoCents).toBe(0);
    expect(ex.situacao).toBe("INTEGRALMENTE_PAGO");
  });
  it("pagamento parcial abaixo da entrada e pagamento rejeitado ignorado", () => {
    expect(resumoFinanceiro({ totalCents: 26000, depositPercent: 50 }, [p("CONFIRMADO", 5000)]).situacao).toBe("PARCIALMENTE_PAGO");
    const r = resumoFinanceiro({ totalCents: 26000, depositPercent: 50 }, [p("REJEITADO", 13000)]);
    expect(r.situacao).toBe("NAO_PAGO");
    expect(r.informadoNaoConfirmadoCents).toBe(0);
  });
  it("valor confirmado de verdade (confirmedCents) vale mais que o informado", () => {
    expect(resumoFinanceiro({ totalCents: 26000, depositPercent: 50 }, [p("CONFIRMADO", 13000, { confirmedCents: 12000 })]).confirmadoCents).toBe(12000);
  });
});

describe("leitura do formulário", () => {
  const FORM_COOKAO = `🍪 FORMULÁRIO DE ENCOMENDA — LA MIA DOLCE VITA
Nome completo: Maria da Silva
Telefone/WhatsApp: (98) 99123-4567
Data da retirada: 19/12
Horário da retirada: 15h30
Produto: Cookão
Tamanho: 20 cm
Sabor da massa: red velvet
Sabor do recheio: Nutella
Decoração com frutas: Sim
Observações: escrever Parabéns`;
  it("lê o formulário padrão do cookão sem IA", () => {
    const l = lerFormularioPorRegras(FORM_COOKAO);
    expect(l).toMatchObject({ nome: "Maria da Silva", telefone: "5598991234567", data: { dia: 19, mes: 12, ano: null }, minutos: 930, produto: "COOKAO", tamanhoCm: 20, massa: "red velvet", recheio: "Nutella", frutas: true, observacoes: "escrever Parabéns" });
    const r = montarRascunho(l, cat, HOJE);
    expect(r.faltando).toEqual([]);
    expect(r.dataIso).toBe("2026-12-19");
    expect(r.anoAssumido).toBe(true);
    expect(r.avisos.join(" ")).toMatch(/ano/);
    const preco = calcularItens(cat, r.itens);
    expect(preco.totalCents).toBe(30000 + 4000); // especial 20 cm + frutas
  });
  it("lê mini cookies com os sabores em linhas, em qualquer ordem, e aceita variações de escrita", () => {
    const l = lerFormularioPorRegras(`Telefone: 98 98888-7777
Nome: Joao
Produto: Mini cookies de 10g
Data: 12/12/2026
Horário: 14:00
Quantidade total: 100
Sabores escolhidos e quantidade de cada sabor:
30 tradicionais
- 40 triplos
Red Velvet: 30`);
    expect(l.produto).toBe("MINI");
    expect(l.quantidadeTotal).toBe(100);
    expect(l.sabores.map((s) => s.quantidade)).toEqual([30, 40, 30]);
    const r = montarRascunho(l, cat, HOJE);
    expect(r.faltando).toEqual([]);
    const preco = calcularItens(cat, r.itens);
    expect(preco.erros).toEqual([]);
    expect(preco.totalCents).toBe(18000);
  });
  it("campo faltando é apontado e nada é inventado", () => {
    const r = montarRascunho(lerFormularioPorRegras("Nome completo: Ana\nProduto: Cookão\nTamanho: 25 cm"), cat, HOJE);
    expect(r.faltando).toEqual(expect.arrayContaining(["Telefone/WhatsApp", "Data da retirada", "Horário da retirada", "Sabor da massa", "Sabor do recheio"]));
    // o item vem só com o que foi lido (tamanho); massa e recheio ficam vazios e o cálculo acusa erro — nada é inventado
    expect(r.itens).toEqual([expect.objectContaining({ kind: "COOKAO", sizeCm: 25, massaId: null, recheioId: null })]);
    expect(calcularItens(cat, r.itens).erros.length).toBeGreaterThan(0);
  });
  it("sabor ambíguo é avisado e frutas não informada vira Não", () => {
    const l = lerFormularioPorRegras("Nome: A\nTelefone: 98991112222\nData: 10/12\nHorário: 13h\nProduto: cookies de 65g\nSabores: 10 triplo, 10 tradicional, 10 nutella");
    const r = montarRascunho(l, cat, HOJE);
    expect(r.avisos.join(" ")).toMatch(/Triplo/);
    const c = montarRascunho(lerFormularioPorRegras("Produto: Cookão\nTamanho: 20 cm\nSabor da massa: Tradicional\nSabor do recheio: Ninho"), cat, HOJE);
    expect((c.itens[0] as any).fruits).toBe(false);
    expect(c.avisos.join(" ")).toMatch(/frutas/i);
  });
  it("IA indisponível: cai no leitor por regras e informa o status", async () => {
    const falha = async () => { throw new Error("sem internet"); };
    const r = await lerFormulario(FORM_COOKAO, falha);
    expect(r.iaStatus).toBe("INDISPONIVEL");
    expect(r.leitura.nome).toBe("Maria da Silva");
    expect((await lerFormulario(FORM_COOKAO, null)).iaStatus).toBe("DESLIGADA");
  });
  it("IA disponível: usa a leitura da IA e completa o que ela deixou em branco com as regras", async () => {
    const ia = async () => ({ nome: "Maria S.", telefone: null, dia: 19, mes: 12, ano: null, horario: null, produto: "COOKAO", tamanhoCm: 20, massa: null, recheio: null, frutas: null, quantidadeTotal: null, sabores: [], observacoes: null, valorInformado: null, modalidade: null });
    const r = await lerFormulario(FORM_COOKAO, ia);
    expect(r.iaStatus).toBe("OK");
    expect(r.leitura.nome).toBe("Maria S.");
    expect(r.leitura.telefone).toBe("5598991234567"); // veio das regras
    expect(r.leitura.minutos).toBe(930);
  });
  it("telefone e horário normalizados", () => {
    expect(normalizarTelefone("(98) 99123-4567")).toBe("5598991234567");
    expect(normalizarTelefone("123")).toBeNull();
    expect(lerHorario("15h30")).toBe(930);
    expect(lerHorario("12h")).toBe(720);
    expect(lerHorario("às 3 da tarde")).toBe(900);
  });
});

describe("mensagens e cronograma", () => {
  const fin = (saldo: number) => ({ totalCents: 26000, entradaMinimaCents: 13000, confirmadoCents: 26000 - saldo, informadoNaoConfirmadoCents: 0, saldoCents: saldo, excessoCents: 0, entradaFaltanteCents: 0, entradaOk: true, quitado: saldo === 0, temComprovanteEmConferencia: false, situacao: "ENTRADA_CONFIRMADA" as const });
  const base: PedidoMsg = {
    number: 1, customerName: "Cliente Exemplo", phone: "5598991234567", pickupDate: dataDeIso("2026-12-19"), pickupMin: 11 * 60 + 30, modality: "RETIRADA", keyword: "CARAMELO DOURADO", notes: null, totalCents: 26000, fin: fin(13000),
    items: [{ kind: "COOKAO", label: "x", sizeCm: 20, category: "TRADICIONAL", massa: "Tradicional", recheio: "Brigadeiro", flavor: null, quantity: 1, fruits: false, unitPriceCents: 26000, totalCents: 26000 }],
  };
  const minis: PedidoMsg = {
    ...base, number: 2, customerName: "Cliente Exemplo 2", pickupMin: 15 * 60, keyword: "AVELÃ CROCANTE", fin: fin(0),
    items: [["Tradicional", 30], ["Triplo Chocolate", 40], ["Red Velvet", 30]].map(([f, q]) => ({ kind: "MINI" as const, label: "x", sizeCm: null, category: null, massa: null, recheio: null, flavor: f as string, quantity: q as number, fruits: false, unitPriceCents: 180, totalCents: (q as number) * 180 })),
  };
  it("cronograma: ordenado por horário, sem emoji, sem total nem entrada, só saldo ou 'Encomenda paga'", () => {
    const t = textoCronograma(dataDeIso("2026-12-19"), [minis, base]).replace(/\u00a0/g, " ");
    expect(t.indexOf("11h30")).toBeLessThan(t.indexOf("15h"));
    expect(t).toContain("Falta cobrar: R$ 130,00.");
    expect(t).toContain("Encomenda paga.");
    expect(t).toContain("Palavra-chave: CARAMELO DOURADO");
    expect(t).toContain("Produto: 100 mini cookies de 10 g");
    expect(t).toContain("30 Tradicional");
    expect(t).not.toMatch(/R\$ 260|R\$ 180|entrada|total/i);
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u);
  });
  it("resumo de produção soma por sabor e destaca frutas, sem dinheiro", () => {
    const comFrutas = { ...base, number: 3, items: [{ ...base.items[0], fruits: true }] };
    const r = resumoDeProducao([base, minis, comFrutas]);
    expect(r.mini).toEqual([{ sabor: "Red Velvet", quantidade: 30 }, { sabor: "Tradicional", quantidade: 30 }, { sabor: "Triplo Chocolate", quantidade: 40 }]);
    expect(r.cookoes).toEqual([{ descricao: "Tradicionais de 20 cm", quantidade: 2 }]);
    expect(r.comFrutas).toHaveLength(1);
  });
  it("confirmação ao cliente traz total, pago, restante e palavra-chave; todos os modelos geram texto", () => {
    const t = mensagemConfirmacao(base).replace(/\u00a0/g, " ");
    expect(t).toContain("Valor total: R$ 260,00");
    expect(t).toContain("Valor restante: R$ 130,00");
    expect(t).toContain("Palavra-chave: CARAMELO DOURADO");
    for (const m of MODELOS_MENSAGEM) expect(m.texto(base).length).toBeGreaterThan(10);
  });
  it("mensagem de registro: avisa horário ajustado e cobra 50% ou o valor total; produção recebe aviso sem dinheiro", () => {
    const naoPagou = { ...base, pickupMin: 12 * 60, horarioPedidoMin: 11 * 60, fin: { ...fin(26000), confirmadoCents: 0, entradaOk: false, entradaFaltanteCents: 13000, quitado: false, situacao: "NAO_PAGO" as const } };
    const t = mensagemRegistro(naoPagou).replace(/\u00a0/g, " ");
    expect(t).toContain("Ajustamos o horário de retirada para 12h");
    expect(t).toContain("entrada de R$ 130,00 (50%)");
    expect(t).toContain("valor total de R$ 260,00");
    expect(t).toContain("a seu critério");
    const cobranca = MODELOS_MENSAGEM.find((m) => m.id === "entrada")!.texto(naoPagou).replace(/\u00a0/g, " ");
    expect(cobranca).toContain("R$ 130,00");
    expect(cobranca).toContain("R$ 260,00");
    const emConferencia = mensagemRegistro({ ...naoPagou, horarioPedidoMin: null, fin: { ...naoPagou.fin, temComprovanteEmConferencia: true } });
    expect(emConferencia).toContain("estamos conferindo");
    expect(emConferencia).not.toContain("precisamos da entrada");
    const p = mensagemProducao(naoPagou).replace(/\u00a0/g, " ");
    expect(p).toContain("NOVA ENCOMENDA nº 1");
    expect(p).toContain("pré-reserva");
    expect(p).not.toMatch(/R\$/);
  });
  it("palavra-chave: duas palavras maiúsculas", () => {
    expect(sortearPalavraChave(() => 0.1)).toMatch(/^[A-ZÀ-Ú]+ [A-ZÀ-Ú]+$/);
  });
});
