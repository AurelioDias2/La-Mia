// Planilha Excel da escala 5x2 (só servidor). Abas: Escala (grade), Lista de folgas, Resumo por pessoa e Equipe.
import ExcelJS from "exceljs";
import { PrismaClient, Prisma } from "@prisma/client";
import { DIA_CURTO, DIA_LONGO, ativoNoDia, brCurta, diaSemana, somaDias, type Folgas } from "@/lib/folgas5x2";
import { folgasEntre, lerPessoas, lerSetores } from "@/lib/folgas5x2-db";
import { RegraDeliveryError } from "@/lib/delivery-errors";
import { neutralizarFormula } from "@/lib/exportacao";

type Tx = PrismaClient | Prisma.TransactionClient;
const BORDO = "FF651D35";
const CINZA = "FFF7F8FA";
const borda = { style: "thin" as const, color: { argb: "FFE5E7EB" } };
const caixa = { top: borda, bottom: borda, left: borda, right: borda };
const t = (v: string) => neutralizarFormula(v);

export async function montarPlanilha(tx: Tx, de: string, ate: string): Promise<{ buffer: Buffer; nome: string }> {
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  if (!ISO.test(de) || !ISO.test(ate) || ate < de) throw new RegraDeliveryError("DATA_INVALIDA", "Período inválido.");
  if (somaDias(de, 92) < ate) throw new RegraDeliveryError("PERIODO_LONGO", "Escolha no máximo 3 meses por planilha.");
  const dias: string[] = [];
  for (let d = de; d <= ate; d = somaDias(d, 1)) dias.push(d);

  const [pessoas, setores] = await Promise.all([lerPessoas(tx), lerSetores(tx)]);
  const { folgas }: { folgas: Folgas } = await folgasEntre(tx, de, ate);
  const naPlanilha = pessoas.filter((p) => dias.some((d) => ativoNoDia(p, d)));
  const setorDe = new Map(setores.map((s) => [s.key, s]));
  const ordenadas = [...naPlanilha].sort((a, b) => (setores.findIndex((s) => s.key === a.setor) - setores.findIndex((s) => s.key === b.setor)) || a.nome.localeCompare(b.nome, "pt-BR"));

  const wb = new ExcelJS.Workbook();
  wb.creator = "La Mia Dolce Vita";
  const rotuloPeriodo = `${brCurta(de)}/${de.slice(0, 4)} a ${brCurta(ate)}/${ate.slice(0, 4)}`;

  // ---------------- Escala (grade)
  const g = wb.addWorksheet("Escala", { views: [{ state: "frozen", xSplit: 3, ySplit: 3 }] });
  g.getCell("A1").value = `La Mia Dolce Vita — Escala de folgas 5x2 — ${rotuloPeriodo}`;
  g.getCell("A1").font = { bold: true, size: 14, color: { argb: BORDO } };
  g.getRow(3).values = ["Setor", "Pessoa", "Observação", ...dias.map((d) => `${DIA_CURTO[diaSemana(d)]} ${brCurta(d)}`), "Folgas", "Domingos de folga"];
  g.getRow(3).eachCell((c, col) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BORDO } };
    c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    c.border = caixa;
    if (col <= 3) c.alignment = { horizontal: "left", vertical: "middle" };
  });
  g.getRow(3).height = 32;
  let linha = 4;
  for (const s of setores) {
    const doSetor = ordenadas.filter((p) => p.setor === s.key);
    if (doSetor.length === 0) continue;
    const ini = linha;
    for (const p of doSetor) {
      const f = folgas.get(p.id) ?? new Set<string>();
      const r = g.getRow(linha);
      const obs = [p.coringa ? "coringa" : null, p.nota, p.ate ? `até ${brCurta(p.ate)}` : null].filter(Boolean).join(" · ");
      r.getCell(1).value = t(s.rotulo); r.getCell(2).value = t(p.nome); r.getCell(3).value = t(obs);
      dias.forEach((d, i) => {
        const c = r.getCell(4 + i);
        c.alignment = { horizontal: "center", vertical: "middle" };
        c.border = caixa;
        if (!ativoNoDia(p, d)) { c.value = "—"; c.font = { color: { argb: "FFB0B5BD" } }; }
        else if (s.fechaDia !== null && diaSemana(d) === s.fechaDia) { c.value = "Fechado"; c.font = { color: { argb: "FF6B7280" } }; }
        else if (f.has(d)) { c.value = "Folga"; c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BORDO } }; }
        else { c.value = "Trab."; c.font = { color: { argb: "FF6B7280" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: CINZA } }; }
      });
      const nF = dias.filter((d) => f.has(d)).length;
      r.getCell(4 + dias.length).value = nF;
      r.getCell(5 + dias.length).value = dias.filter((d) => f.has(d) && diaSemana(d) === 0).length;
      for (let k = 1; k <= 3; k++) r.getCell(k).border = caixa;
      for (const k of [4 + dias.length, 5 + dias.length]) { r.getCell(k).alignment = { horizontal: "center" }; r.getCell(k).border = caixa; }
      linha++;
    }
    const tr = g.getRow(linha);
    tr.getCell(1).value = t(s.rotulo); tr.getCell(2).value = "Trabalhando no dia (mínimo " + s.minimo + ")";
    dias.forEach((d, i) => {
      const c = tr.getCell(4 + i);
      const ativos = doSetor.filter((p) => ativoNoDia(p, d));
      const fechado = s.fechaDia !== null && diaSemana(d) === s.fechaDia;
      const n = ativos.filter((p) => !folgas.get(p.id)?.has(d)).length;
      c.value = fechado || ativos.length === 0 ? "—" : n;
      c.alignment = { horizontal: "center" };
      c.font = { bold: true, color: { argb: !fechado && ativos.length > 0 && n < s.minimo ? "FFB91C1C" : "FF20232B" } };
    });
    tr.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEFF2" } }; c.border = caixa; if (!c.font?.bold) c.font = { bold: true }; });
    void ini;
    linha += 2;
  }
  g.getColumn(1).width = 22; g.getColumn(2).width = 30; g.getColumn(3).width = 22;
  dias.forEach((_, i) => { g.getColumn(4 + i).width = 8.5; });
  g.getColumn(4 + dias.length).width = 8; g.getColumn(5 + dias.length).width = 12;

  // ---------------- Lista de folgas (uma linha por folga, boa para filtrar)
  const l = wb.addWorksheet("Lista de folgas", { views: [{ state: "frozen", ySplit: 1 }] });
  l.columns = [{ header: "Data", width: 12 }, { header: "Dia da semana", width: 18 }, { header: "Setor", width: 24 }, { header: "Pessoa", width: 32 }];
  l.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  l.getRow(1).eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BORDO } }; });
  const itens = ordenadas.flatMap((p) => dias.filter((d) => folgas.get(p.id)?.has(d)).map((d) => ({ d, p })));
  itens.sort((a, b) => a.d.localeCompare(b.d) || (setorDe.get(a.p.setor)?.rotulo ?? "").localeCompare(setorDe.get(b.p.setor)?.rotulo ?? "") || a.p.nome.localeCompare(b.p.nome, "pt-BR"));
  for (const { d, p } of itens) l.addRow([`${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`, DIA_LONGO[diaSemana(d)], t(setorDe.get(p.setor)?.rotulo ?? ""), t(p.nome)]);
  l.autoFilter = { from: "A1", to: "D1" };

  // ---------------- Resumo por pessoa
  const r = wb.addWorksheet("Resumo por pessoa", { views: [{ state: "frozen", ySplit: 1 }] });
  r.columns = [{ header: "Setor", width: 24 }, { header: "Pessoa", width: 32 }, { header: "Dias no período", width: 16 }, { header: "Folgas", width: 10 }, { header: "Dias de trabalho", width: 17 }, { header: "Domingos de folga", width: 18 }];
  r.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  r.getRow(1).eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BORDO } }; });
  for (const p of ordenadas) {
    const f = folgas.get(p.id) ?? new Set<string>();
    const ativos = dias.filter((d) => ativoNoDia(p, d));
    const s = setorDe.get(p.setor);
    const fechados = ativos.filter((d) => s && s.fechaDia !== null && diaSemana(d) === s.fechaDia).length;
    const nF = ativos.filter((d) => f.has(d)).length;
    r.addRow([t(s?.rotulo ?? ""), t(p.nome), ativos.length, nF, ativos.length - nF - fechados, ativos.filter((d) => f.has(d) && diaSemana(d) === 0).length]);
  }
  r.autoFilter = { from: "A1", to: "F1" };

  // ---------------- Equipe
  const e = wb.addWorksheet("Equipe", { views: [{ state: "frozen", ySplit: 1 }] });
  e.columns = [{ header: "Setor", width: 24 }, { header: "Pessoa", width: 32 }, { header: "Observação", width: 26 }, { header: "Coringa", width: 10 }, { header: "Último dia", width: 14 }];
  e.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  e.getRow(1).eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BORDO } }; });
  for (const p of ordenadas) e.addRow([t(setorDe.get(p.setor)?.rotulo ?? ""), t(p.nome), t(p.nota ?? ""), p.coringa ? "Sim" : "", p.ate ? `${p.ate.slice(8, 10)}/${p.ate.slice(5, 7)}/${p.ate.slice(0, 4)}` : ""]);

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { buffer, nome: `escala-folgas-5x2_${de}_a_${ate}.xlsx` };
}
