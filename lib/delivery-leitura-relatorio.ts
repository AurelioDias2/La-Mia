import { Prisma, PrismaClient } from "@prisma/client";
import { iaLigada } from "@/lib/ia-config";
import type { ExecutorIA } from "@/lib/claude-visao";
import { interpretarRelatorioSite, lerRelatorioSite, type LeituraRelatorioSite } from "@/lib/relatorio-site-ia";

type Tx = PrismaClient | Prisma.TransactionClient;

/**
 * Lê (uma vez) a foto do relatório do site próprio de cada motoboy fechado no dia e guarda o resultado junto da foto.
 * Fotos já lidas não são lidas de novo; leitura que falhou é tentada outra vez. Nunca lança (IA fora do ar = "não lida").
 * Com a IA desligada (LEITURA_IA_ATIVA) não faz nada, a não ser que venha um `executor` (testes).
 */
export async function lerRelatoriosSiteDoDia(tx: Tx, shiftId: string, executor?: ExecutorIA) {
  if (!iaLigada() && !executor) return { lidos: 0 };
  const fechamentos = await tx.motoboyClosing.findMany({
    where: { shiftId, status: "ATIVO", siteReportEvidenceId: { not: null } },
    select: { siteReportEvidence: { select: { id: true, data: true, mimeType: true, aiRead: true } } },
  });
  const pendentes = fechamentos.map((f) => f.siteReportEvidence!).filter((e) => !e.aiRead || (e.aiRead as unknown as LeituraRelatorioSite).status === "FALHOU");
  await Promise.all(
    pendentes.map(async (e) => {
      const imagem = { base64: Buffer.from(e.data).toString("base64"), mimeType: e.mimeType as "image/jpeg" | "image/png" | "image/webp" };
      const leitura = executor ? interpretarRelatorioSite(await executor(imagem).catch(() => null)) : await lerRelatorioSite(imagem);
      await tx.evidence.update({ where: { id: e.id }, data: { aiRead: leitura as unknown as Prisma.InputJsonValue, aiReadAt: new Date() } });
    })
  );
  return { lidos: pendentes.length };
}

/** Lê a foto do relatório do site de UM fechamento (logo depois de fechar o motoboy). */
export async function lerRelatorioSiteDoFechamento(tx: Tx, closingId: string, executor?: ExecutorIA) {
  const c = await tx.motoboyClosing.findUnique({ where: { id: closingId }, select: { shiftId: true, siteReportEvidenceId: true } });
  if (!c?.siteReportEvidenceId) return { lidos: 0 };
  return lerRelatoriosSiteDoDia(tx, c.shiftId, executor);
}
