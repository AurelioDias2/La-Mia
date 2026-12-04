import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rota } from "@/lib/estoque-http";
import { RELATORIOS, gerarRelatorio, type IdRelatorio } from "@/lib/estoque-relatorios";
import { podeGerir, veCustos } from "@/lib/estoque-permissoes";
import { paraCsv, paraExcel, paraPdf, paraTexto } from "@/lib/exportacao";
import { erro } from "@/lib/estoque-core";

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const dia = (t: string | null) => (t && DATA.test(t) ? new Date(`${t}T00:00:00.000Z`) : undefined);

/** Relatório na tela (json) ou exportado: CSV, XLSX, PDF (impressão) ou texto. Exporta TODAS as linhas do filtro (não só a página). */
export const GET = rota("OPERADOR", null, async ({ url, nivel }) => {
  const g = (k: string) => url.searchParams.get(k) || null;
  const id = g("id") as IdRelatorio | null;
  if (!id || !RELATORIOS.some((r) => r.id === id)) throw erro("RELATORIO_INVALIDO", "Escolha um relatório.");
  const de = dia(g("de")), ate = dia(g("ate"));
  if (de && ate && (ate.getTime() < de.getTime() || (ate.getTime() - de.getTime()) / 86400000 > 400)) throw erro("PERIODO_INVALIDO", "Período inválido (máximo 400 dias).");
  const doc = await gerarRelatorio(prisma, id, { de, ate, itemId: g("itemId"), category: g("category"), type: g("type") as never, supplierId: g("supplierId"), locationId: g("locationId"), diasValidade: Number(g("diasValidade")) || undefined }, veCustos(nivel));
  const formato = g("formato") ?? "json";
  // Baixar planilha/PDF leva os dados pra fora do sistema: só Gestor e Administração (o operador vê na tela).
  if (formato !== "json" && !podeGerir(nivel)) throw erro("SO_GESTOR", "Só o Gestor ou a Administração exporta relatórios.");
  const cab = { "Cache-Control": "private, no-store" };
  if (formato === "csv") return new NextResponse(paraCsv(doc), { headers: { ...cab, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${doc.nomeArquivo}.csv"` } });
  if (formato === "xlsx") return new NextResponse(new Uint8Array(await paraExcel(doc)), { headers: { ...cab, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${doc.nomeArquivo}.xlsx"` } });
  if (formato === "pdf") return new NextResponse(Buffer.from(await paraPdf(doc)), { headers: { ...cab, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${doc.nomeArquivo}.pdf"` } });
  if (formato === "texto") return { texto: paraTexto(doc), titulo: doc.titulo };
  return { documento: doc, relatorios: RELATORIOS.filter((r) => !r.custo || veCustos(nivel)).map((r) => ({ id: r.id, nome: r.nome })) };
});
