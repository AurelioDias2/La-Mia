import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { dataDoExpediente } from "@/lib/delivery-date";
import { analisarErros, analisarPeriodo } from "@/lib/delivery-analises";
import { relatorioMotoboy, relatorioTodosMotoboys } from "@/lib/delivery-relatorio-motoboy";
import { resumoDetalhadoDoDia } from "@/lib/delivery-resumo-dia";
import { lerRelatoriosSiteDoDia } from "@/lib/delivery-leitura-relatorio";
import { docResumoDia } from "@/lib/exportacao-resumo-dia";
import { reclamacoesDoPeriodo } from "@/lib/delivery-reclamacoes";
import { periodoDoCiclo, resumoPagamentos, type Ciclo } from "@/lib/delivery-pagamentos";
import { docAnalisePeriodo, docPagamentos, docRelatorioMotoboy, docRelatorioTodosMotoboys } from "@/lib/exportacao-relatorios";
import { paraExcel, paraPdf, paraTexto, type Documento } from "@/lib/exportacao";
import { idsDeFotos, limitarFotos, prepararFotos } from "@/lib/exportacao-fotos";

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const dia = (t: string | null) => (t && DATA.test(t) ? new Date(`${t}T00:00:00.000Z`) : null);
const CICLOS: Ciclo[] = ["SEG_QUI", "SEX_DOM", "SEMANA", "PERSONALIZADO"];
const erro = (status: number, message: string, error = "DADOS_INVALIDOS") => NextResponse.json({ error, message }, { status });

/**
 * Relatórios em MENSAGEM (WhatsApp), PDF ou EXCEL.
 *   ?relatorio=motoboy|periodo|dia|pagamentos & formato=texto|pdf|xlsx
 *   motoboy: motoboyId, de, ate · periodo: de, ate · dia: (hoje) · pagamentos: ciclo, ref | de, ate
 * Todo mundo do Delivery: motoboy (sem pagamentos) e dia. Administração/Responsável: periodo, pagamentos e a parte de pagamentos do motoboy.
 */
export async function GET(req: Request) {
  const { level, error } = await requireDelivery();
  if (error) return naoAutorizado();
  const gerente = level === "ADMIN" || level === "RESPONSAVEL";
  const q = new URL(req.url).searchParams;
  const relatorio = q.get("relatorio") ?? "";
  const formato = q.get("formato") ?? "texto";
  if (!["texto", "pdf", "xlsx", "json"].includes(formato)) return erro(400, "Formato inválido.");

  const hoje = dataDoExpediente();
  const de = dia(q.get("de")) ?? hoje;
  const ate = dia(q.get("ate")) ?? de;
  if (ate < de || (ate.getTime() - de.getTime()) / 86400000 > 93) return erro(400, "Período inválido (máximo 93 dias).");

  try {
    let doc: Documento;
    if (relatorio === "motoboy") {
      const id = q.get("motoboyId");
      if (!id) return erro(400, "Escolha o motoboy.");
      doc = id === "todos"
        ? docRelatorioTodosMotoboys(await relatorioTodosMotoboys(prisma, { de, ate, comPagamentos: gerente }))
        : docRelatorioMotoboy(await relatorioMotoboy(prisma, { motoboyId: id, de, ate, comPagamentos: gerente }));
    } else if (relatorio === "periodo") {
      if (!gerente) return erro(403, "Esse relatório é da Administração e do responsável pelo setor.", "ACESSO_NAO_AUTORIZADO");
      const [a, e] = await Promise.all([analisarPeriodo(prisma, de, ate), analisarErros(prisma, de, ate)]);
      doc = docAnalisePeriodo(a, e, await reclamacoesDoPeriodo(prisma, de, ate));
    } else if (relatorio === "dia") {
      // Resumo completo de um dia (hoje, ou o dia escolhido em ?data=AAAA-MM-DD).
      const shift = await prisma.deliveryShift.findUnique({ where: { businessDate: dia(q.get("data")) ?? hoje } });
      if (!shift) return erro(409, "Não há expediente nesse dia.", "SEM_EXPEDIENTE");
      // Antes de montar: lê as fotos do relatório do site que ainda não foram lidas (uma vez só; fica guardado).
      await lerRelatoriosSiteDoDia(prisma, shift.id);
      doc = docResumoDia(await resumoDetalhadoDoDia(prisma, shift.id));
    } else if (relatorio === "pagamentos") {
      if (!gerente) return erro(403, "Esse relatório é da Administração e do responsável pelo setor.", "ACESSO_NAO_AUTORIZADO");
      const ciclo = CICLOS.includes(q.get("ciclo") as Ciclo) ? (q.get("ciclo") as Ciclo) : "SEMANA";
      const { de: ini, ate: fim } = periodoDoCiclo(ciclo, dia(q.get("ref")) ?? hoje, dia(q.get("de")) && dia(q.get("ate")) ? { de: dia(q.get("de"))!, ate: dia(q.get("ate"))! } : undefined);
      doc = docPagamentos(await resumoPagamentos(prisma, ini, fim));
    } else {
      return erro(400, "Relatório inválido.");
    }

    // Na tela (json) vai tudo, com as fotos abrindo do servidor; nos arquivos as fotos são limitadas e reduzidas.
    if (formato === "json") return NextResponse.json({ documento: doc });
    doc = limitarFotos(doc);
    if (formato === "texto") return NextResponse.json({ texto: paraTexto(doc, { baseUrl: new URL(req.url).origin }), titulo: doc.titulo });
    // PDF e Excel levam as fotos dentro (reduzidas)
    const fotos = await prepararFotos(idsDeFotos(doc), async (id) => {
      const ev = await prisma.evidence.findUnique({ where: { id }, select: { data: true } });
      return ev ? Buffer.from(ev.data) : null;
    });
    if (formato === "pdf") {
      return new NextResponse(Buffer.from(await paraPdf(doc, fotos)), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${doc.nomeArquivo}.pdf"`, "Cache-Control": "private, no-store" } });
    }
    return new NextResponse(new Uint8Array(await paraExcel(doc, fotos)), {
      headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${doc.nomeArquivo}.xlsx"`, "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
