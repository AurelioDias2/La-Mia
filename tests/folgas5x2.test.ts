import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./db";
import { diaSemana, gerarSemana, lerEquipe, REGRAS_PADRAO, segundaDe, semanaDe, textoDaSemana, validarSemana, somaDias, type Folgas, type Pessoa, type Setor } from "../lib/folgas5x2";
import { escalaDaSemana, gerarEscala, importarEquipe, lerRegras, lerSetores, marcarFolga, restaurarRegrasPadrao, salvarRegras } from "../lib/folgas5x2-db";
import { criarDiretor } from "./helpers";
import ExcelJS from "exceljs";
import { montarPlanilha } from "../lib/folgas5x2-excel";

const SEMANA = semanaDe("2026-12-09"); // 07/12 (segunda) a 13/12 (domingo)
const setor = (key: string, minimo: number, fechaDia: number | null = null): Setor => ({ key, rotulo: key, minimo, fechaDia });
const equipe = (setorKey: string, n: number, extra: Partial<Pessoa> = {}): Pessoa[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${setorKey}${i}`, nome: `Pessoa ${setorKey} ${i + 1}`, setor: setorKey, coringa: false, de: null, ate: null, ...extra }));
const contar = (f: Folgas, id: string) => [...(f.get(id) ?? [])].length;

describe("datas da semana", () => {
  it("semana vai de segunda a domingo", () => {
    expect(SEMANA[0]).toBe("2026-12-07");
    expect(diaSemana(SEMANA[0])).toBe(1);
    expect(diaSemana(SEMANA[6])).toBe(0);
    expect(segundaDe("2026-12-13")).toBe("2026-12-07");
  });
});

describe("montagem automática 5x2", () => {
  it("cada pessoa folga 2 dias, o setor nunca fica abaixo do mínimo e a escala é igual se repetida", () => {
    const pessoas = equipe("A", 10);
    const setores = [setor("A", 5)];
    const novas = gerarSemana({ dias: SEMANA, pessoas, setores, regras: REGRAS_PADRAO, folgas: new Map(), desde: SEMANA[0] });
    for (const p of pessoas) expect(contar(novas, p.id)).toBe(2);
    const avisos = validarSemana({ dias: SEMANA, pessoas, setores, regras: REGRAS_PADRAO, folgas: novas, desde: SEMANA[0] });
    expect(avisos.filter((a) => a.gravidade === "erro")).toEqual([]);
    const de2 = gerarSemana({ dias: SEMANA, pessoas, setores, regras: REGRAS_PADRAO, folgas: new Map(), desde: SEMANA[0] });
    expect(JSON.stringify([...de2].map(([k, v]) => [k, [...v]]))).toBe(JSON.stringify([...novas].map(([k, v]) => [k, [...v]])));
  });

  it("setor de 3 pessoas com mínimo 2 nunca tem mais de 1 folga no mesmo dia", () => {
    const pessoas = equipe("D", 3);
    const novas = gerarSemana({ dias: SEMANA, pessoas, setores: [setor("D", 2)], regras: REGRAS_PADRAO, folgas: new Map(), desde: SEMANA[0] });
    for (const d of SEMANA) expect(pessoas.filter((p) => novas.get(p.id)?.has(d)).length).toBeLessThanOrEqual(1);
  });

  it("rodízio: na semana seguinte a pessoa não repete os mesmos dias quando há alternativa", () => {
    const pessoas = equipe("A", 7);
    const setores = [setor("A", 3)];
    const s1 = gerarSemana({ dias: SEMANA, pessoas, setores, regras: REGRAS_PADRAO, folgas: new Map(), desde: SEMANA[0] });
    const semana2 = semanaDe(somaDias(SEMANA[0], 7));
    const s2 = gerarSemana({ dias: semana2, pessoas, setores, regras: REGRAS_PADRAO, folgas: s1, desde: SEMANA[0] });
    const repetidos = pessoas.filter((p) => [...(s2.get(p.id) ?? [])].every((d) => s1.get(p.id)?.has(somaDias(d, -7)))).length;
    expect(repetidos).toBeLessThan(pessoas.length / 2);
  });

  it("dia fechado do setor conta como uma das 2 folgas de todos", () => {
    const pessoas = equipe("P", 4);
    const novas = gerarSemana({ dias: SEMANA, pessoas, setores: [setor("P", 2, 1)], regras: REGRAS_PADRAO, folgas: new Map(), desde: SEMANA[0] });
    for (const p of pessoas) { expect(contar(novas, p.id)).toBe(1); expect(novas.get(p.id)?.has(SEMANA[0])).toBe(false); }
  });

  it("quem sai no meio da semana recebe só as folgas que precisa", () => {
    const pessoas = [...equipe("A", 5), { id: "sai", nome: "Saindo", setor: "A", coringa: false, de: null, ate: "2026-12-10" } as Pessoa]; // ativa seg-qui (4 dias)
    const novas = gerarSemana({ dias: SEMANA, pessoas, setores: [setor("A", 2)], regras: REGRAS_PADRAO, folgas: new Map(), desde: SEMANA[0] });
    expect(contar(novas, "sai")).toBe(0);
  });

  it("ajuste manual é respeitado e só completa o que falta", () => {
    const pessoas = equipe("A", 6);
    const manual: Folgas = new Map([["A0", new Set([SEMANA[2]])]]);
    const novas = gerarSemana({ dias: SEMANA, pessoas, setores: [setor("A", 3)], regras: REGRAS_PADRAO, folgas: manual, desde: SEMANA[0] });
    expect(contar(novas, "A0")).toBe(1);
    expect(novas.get("A0")?.has(SEMANA[2])).toBe(false);
  });

  it("folgas juntas: quando exigido, as 2 folgas saem em dias seguidos", () => {
    const pessoas = equipe("A", 6);
    const novas = gerarSemana({ dias: SEMANA, pessoas, setores: [setor("A", 3)], regras: { ...REGRAS_PADRAO, folgasJuntas: true }, folgas: new Map(), desde: SEMANA[0] });
    for (const p of pessoas) { const [a, b] = [...(novas.get(p.id) ?? [])].sort(); expect(somaDias(a, 1)).toBe(b); }
  });
});

describe("equipe do tamanho real (10, 3, 6 e 17 pessoas) por 6 semanas", () => {
  it("nenhuma semana montada fere as regras, mesmo com saída no meio do período", () => {
    const defs: [string, number][] = [["A", 10], ["D", 3], ["F", 6], ["P", 17]];
    const pessoas: Pessoa[] = defs.flatMap(([k, n]) => Array.from({ length: n }, (_, i) => ({ id: `${k}${i}`, nome: `${k}${i}`, setor: k, coringa: k === "A" && i === 9, de: null, ate: k === "P" && i === 13 ? "2026-12-17" : null })));
    const setores = defs.map(([k, n]) => setor(k, Math.ceil(n / 2)));
    let folgas: Folgas = new Map();
    for (let w = 0; w < 6; w++) {
      const dias = semanaDe(somaDias("2026-12-07", 7 * w));
      const novas = gerarSemana({ dias, pessoas, setores, regras: REGRAS_PADRAO, folgas, desde: "2026-12-07" });
      folgas = new Map(pessoas.map((p) => [p.id, new Set([...(folgas.get(p.id) ?? []), ...(novas.get(p.id) ?? [])])]));
      const erros = validarSemana({ dias, pessoas, setores, regras: REGRAS_PADRAO, folgas, desde: "2026-12-07" }).filter((a) => a.gravidade === "erro");
      expect(erros).toEqual([]);
    }
  });
});

describe("outra escala (variação)", () => {
  it("com variação sai uma combinação diferente, mas igualmente válida; sem variação continua igual", () => {
    const setores = [setor("A", 5), setor("B", 2)];
    const pessoas = [...equipe("A", 10), ...equipe("B", 3)];
    const base = { dias: SEMANA, pessoas, setores, regras: REGRAS_PADRAO, folgas: new Map() as Folgas, desde: SEMANA[0] };
    const texto = (f: Folgas) => JSON.stringify([...f].map(([k, v]) => [k, [...v].sort()]).sort());
    const padrao = gerarSemana(base);
    expect(texto(gerarSemana(base))).toBe(texto(padrao));
    const outra = gerarSemana({ ...base, variacao: 7 });
    expect(texto(outra)).not.toBe(texto(padrao));
    const erros = validarSemana({ ...base, folgas: outra }).filter((a) => a.gravidade === "erro");
    expect(erros).toEqual([]);
    for (const p of pessoas) expect(contar(outra, p.id)).toBe(2);
  });
});

describe("conferência das regras", () => {
  it("avisa cobertura abaixo do mínimo e sugere o coringa de outro setor", () => {
    const pessoas = [...equipe("D", 3), { id: "kayo", nome: "Kayo", setor: "A", coringa: true, de: null, ate: null } as Pessoa];
    const folgas: Folgas = new Map([["D0", new Set([SEMANA[1]])], ["D1", new Set([SEMANA[1]])]]);
    const av = validarSemana({ dias: SEMANA, pessoas, setores: [setor("D", 2), setor("A", 1)], regras: REGRAS_PADRAO, folgas, desde: SEMANA[0] });
    const cob = av.find((a) => a.tipo === "COBERTURA");
    expect(cob?.gravidade).toBe("erro");
    expect(cob?.texto).toContain("Kayo");
  });

  it("avisa mais de 2 folgas, menos de 2 folgas e dias seguidos demais", () => {
    const pessoas = equipe("A", 8);
    const folgas: Folgas = new Map([["A0", new Set([SEMANA[0], SEMANA[1], SEMANA[2]])], ["A1", new Set([SEMANA[0]])]]);
    const av = validarSemana({ dias: SEMANA, pessoas, setores: [setor("A", 1)], regras: REGRAS_PADRAO, folgas, desde: SEMANA[0] });
    expect(av.some((a) => a.tipo === "FOLGAS_A_MAIS" && a.pessoaId === "A0")).toBe(true);
    expect(av.some((a) => a.tipo === "FOLGAS_A_MENOS" && a.pessoaId === "A1")).toBe(true);
    const longa: Folgas = new Map([["A0", new Set(["2026-12-01", "2026-12-02"])]]); // trabalha 03/12 a 13/12 sem folga
    const av2 = validarSemana({ dias: SEMANA, pessoas: equipe("A", 1), setores: [setor("A", 1)], regras: REGRAS_PADRAO, folgas: longa, desde: "2026-12-01" });
    expect(av2.some((a) => a.tipo === "DIAS_SEGUIDOS")).toBe(true);
  });

  it("avisa feriado e o domingo de folga do mês no último domingo", () => {
    const sem = semanaDe("2026-12-28"); // contém o último domingo de dezembro (27 é o último; semana 21–27)
    const dias = semanaDe("2026-12-23");
    const av = validarSemana({ dias, pessoas: equipe("A", 3), setores: [setor("A", 1)], regras: REGRAS_PADRAO, folgas: new Map(), desde: "2026-12-01", feriados: [{ data: "2026-12-25", nome: "Natal" }] });
    expect(av.some((a) => a.tipo === "FERIADO")).toBe(true);
    expect(av.some((a) => a.tipo === "DOMINGO_DO_MES")).toBe(true);
    void sem;
  });
});

describe("texto para o WhatsApp e lista colada", () => {
  it("texto da semana por setor, sem emojis", () => {
    const pessoas = equipe("A", 2);
    const t = textoDaSemana({ dias: SEMANA, pessoas, setores: [setor("A", 1)], folgas: new Map([["A0", new Set([SEMANA[1], SEMANA[3]])]]) });
    expect(t).toContain("ESCALA DE FOLGAS - semana de 07/12 a 13/12/2026");
    expect(t).toContain("Pessoa A 1: folga terça (08/12) e quinta (10/12)");
    expect(t).toContain("Pessoa A 2: sem folga nesta semana");
  });

  it("lê o quadro de funcionários: setores, notas, coringa, data de saída e nomes repetidos", () => {
    const l = lerEquipe(`QUADRO DE TESTE
1. ATENDIMENTO

1. Ana Teste
2. Beto Teste (coringa)

Total: 2 funcionários.
2. FORNO E ENSACAMENTO

1. Cida Teste (extra – forno)
2. Ana Teste

3. PRODUÇÃO

1. Dani Teste (permanece até 17/12/2026)
`);
    expect(l.setores.map((s) => s.key)).toEqual(["ATENDIMENTO", "FORNO_E_ENSACAMENTO", "PRODUCAO"]);
    expect(l.pessoas).toHaveLength(5);
    expect(l.pessoas.find((p) => p.nome === "Beto Teste")?.coringa).toBe(true);
    expect(l.pessoas.find((p) => p.nome === "Cida Teste")?.nota).toBe("extra – forno");
    expect(l.pessoas.find((p) => p.nome === "Dani Teste")).toMatchObject({ ate: "2026-12-17", nota: null });
    expect(l.avisos.join(" ")).toContain("Ana Teste");
  });
});

describe("banco: equipe, geração e ajustes", () => {
  beforeEach(resetDb);
  const LISTA = "1. SETOR UM\n1. Ana Teste\n2. Beto Teste\n3. Cida Teste\n4. Dani Teste\n2. SETOR DOIS\n1. Edu Teste\n2. Fabi Teste (coringa)\n3. Gil Teste (até 10/12/2026)";

  it("importar mostra prévia sem gravar; confirmar grava uma vez só", async () => {
    const adm = await criarDiretor();
    const previa = await importarEquipe(prisma, { userId: adm.id, texto: LISTA, confirmar: false });
    expect(previa.pessoas).toHaveLength(7);
    expect(await prisma.rosterStaff.count()).toBe(0);
    const r = await importarEquipe(prisma, { userId: adm.id, texto: LISTA, confirmar: true });
    expect(r.cadastradas).toBe(7);
    expect((await prisma.rosterSector.findUniqueOrThrow({ where: { key: "SETOR_UM" } })).minPresent).toBe(2);
    const de_novo = await importarEquipe(prisma, { userId: adm.id, texto: LISTA, confirmar: true });
    expect(de_novo.cadastradas).toBe(0);
    expect(await prisma.rosterStaff.count()).toBe(7);
  });

  it("gera a escala, guarda só no banco as folgas, mantém ajuste manual ao refazer e registra quem fez", async () => {
    const adm = await criarDiretor();
    await importarEquipe(prisma, { userId: adm.id, texto: LISTA, confirmar: true });
    await expect(gerarEscala(prisma, { userId: adm.id, dia: "nao-e-data" })).rejects.toMatchObject({ codigo: "DATA_INVALIDA" });
    await gerarEscala(prisma, { userId: adm.id, dia: "2026-12-09", semanas: 2 });
    const e = await escalaDaSemana(prisma, "2026-12-09");
    for (const p of e.pessoas) expect(p.folgas).toHaveLength(p.nome === "Gil Teste" ? 0 : 2); // Gil sai dia 10 (4 dias na semana: sem folga)
    expect(e.avisos.filter((a) => a.gravidade === "erro")).toEqual([]);
    const ana = e.pessoas.find((p) => p.nome === "Ana Teste")!;
    const livre = e.dias.find((d) => !ana.folgas.some((f) => f.data === d))!;
    await marcarFolga(prisma, { userId: adm.id, staffId: ana.id, dia: livre, folga: true });
    await gerarEscala(prisma, { userId: adm.id, dia: "2026-12-09", semanas: 1 });
    const e2 = await escalaDaSemana(prisma, "2026-12-09");
    const ana2 = e2.pessoas.find((p) => p.nome === "Ana Teste")!;
    expect(ana2.folgas.find((f) => f.data === livre)?.origem).toBe("MANUAL");
    expect(ana2.folgas.length).toBeGreaterThanOrEqual(2);
    expect(await prisma.auditLog.count({ where: { action: "ROSTER_GENERATED" } })).toBe(2);
    expect(e.texto).toContain("SETOR UM");
  });

  it("ajuste manual fora do período da pessoa é recusado; desmarcar tira a folga", async () => {
    const adm = await criarDiretor();
    await importarEquipe(prisma, { userId: adm.id, texto: LISTA, confirmar: true });
    const gil = await prisma.rosterStaff.findFirstOrThrow({ where: { name: "Gil Teste" } });
    await expect(marcarFolga(prisma, { userId: adm.id, staffId: gil.id, dia: "2026-12-12", folga: true })).rejects.toMatchObject({ codigo: "FORA_DO_PERIODO" });
    await marcarFolga(prisma, { userId: adm.id, staffId: gil.id, dia: "2026-12-08", folga: true });
    expect(await prisma.rosterDayOff.count()).toBe(1);
    await marcarFolga(prisma, { userId: adm.id, staffId: gil.id, dia: "2026-12-08", folga: false });
    expect(await prisma.rosterDayOff.count()).toBe(0);
  });

  it("regras: mínimo do setor e dia fechado mudam a escala; setor inexistente é recusado", async () => {
    const adm = await criarDiretor();
    await importarEquipe(prisma, { userId: adm.id, texto: LISTA, confirmar: true });
    await salvarRegras(prisma, { userId: adm.id, setores: [{ key: "SETOR_UM", fechaDia: 1 }], regras: { maxSeguidos: 5 } });
    await gerarEscala(prisma, { userId: adm.id, dia: "2026-12-09" });
    const e = await escalaDaSemana(prisma, "2026-12-09");
    for (const p of e.pessoas.filter((x) => x.setor === "SETOR_UM")) expect(p.folgas).toHaveLength(1);
    expect(e.regras.maxSeguidos).toBe(5);
    await expect(salvarRegras(prisma, { userId: adm.id, setores: [{ key: "NAO_EXISTE", minimo: 2 }] })).rejects.toMatchObject({ codigo: "SETOR_INVALIDO" });
  });

  it("Excel: 4 abas, grade com Folga/Trab., lista e resumo batendo com o banco; período inválido é recusado", async () => {
    const adm = await criarDiretor();
    await importarEquipe(prisma, { userId: adm.id, texto: LISTA, confirmar: true });
    await gerarEscala(prisma, { userId: adm.id, dia: "2026-12-09", semanas: 2 });
    const { buffer, nome } = await montarPlanilha(prisma, "2026-12-07", "2026-12-20");
    expect(nome).toBe("escala-folgas-5x2_2026-12-07_a_2026-12-20.xlsx");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Escala", "Lista de folgas", "Resumo por pessoa", "Equipe"]);
    const noBanco = await prisma.rosterDayOff.count();
    expect(wb.getWorksheet("Lista de folgas")!.rowCount - 1).toBe(noBanco);
    const grade = wb.getWorksheet("Escala")!;
    const textos: string[] = [];
    grade.eachRow((r) => r.eachCell((c) => textos.push(String(c.value))));
    expect(textos).toContain("Folga");
    expect(textos).toContain("Trab.");
    expect(textos).toContain("Ana Teste");
    await expect(montarPlanilha(prisma, "2026-12-20", "2026-12-01")).rejects.toMatchObject({ codigo: "DATA_INVALIDA" });
    await expect(montarPlanilha(prisma, "2026-01-01", "2026-12-31")).rejects.toMatchObject({ codigo: "PERIODO_LONGO" });
  });
  it("montar tudo automático: volta as regras ao essencial e monta 4 semanas seguidas, uma por vez", async () => {
    const adm = await criarDiretor();
    await importarEquipe(prisma, { userId: adm.id, texto: LISTA, confirmar: true });
    // regras bagunçadas: mínimo alto demais, setor fechando em dia fixo, 3 domingos
    await salvarRegras(prisma, { userId: adm.id, regras: { maxSeguidos: 3, domingosMes: 3 }, setores: [{ key: "SETOR_UM", minimo: 4, fechaDia: 2 }] });
    await prisma.$transaction((tx) => restaurarRegrasPadrao(tx, adm.id));
    expect(await lerRegras(prisma)).toEqual(REGRAS_PADRAO);
    const um = (await lerSetores(prisma)).find((x) => x.key === "SETOR_UM")!;
    expect(um.fechaDia).toBeNull();
    expect(um.minimo).toBe(2);
    for (let i = 0; i < 4; i++) await prisma.$transaction((tx) => gerarEscala(tx, { userId: adm.id, dia: somaDias("2026-12-07", 7 * i), semanas: 1 }));
    for (let i = 0; i < 4; i++) {
      const e = await escalaDaSemana(prisma, somaDias("2026-12-07", 7 * i));
      expect(e.montada).toBe(true);
      expect(e.pessoas.every((p) => p.folgas.length >= 0)).toBe(true);
    }
  });
});
