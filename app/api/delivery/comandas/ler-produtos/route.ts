import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { iaLigada } from "@/lib/ia-config";
import { lerCorpo, naoAutorizado } from "@/lib/delivery-http";
import { lerComandaSchema } from "@/lib/delivery-validations";
import { lerProdutosComanda } from "@/lib/comanda-produtos-ia";

const LIMITE_POR_HORA = 150;

// Lê os PRODUTOS e preços da comanda reimpressa (IA, no servidor). Guarda o resultado
// original junto da foto. Falha da IA nunca é erro: a tela segue pro modo manual.
export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  // IA desligada: a tela segue 100% manual (a foto continua obrigatória).
  if (!iaLigada()) return NextResponse.json({ desligada: true, leitura: null });
  const { data, resposta } = await lerCorpo(req, lerComandaSchema);
  if (resposta) return resposta;

  const ev = await prisma.evidence.findUnique({
    where: { id: data.evidenceId },
    include: { wrongOrder: { select: { id: true } } },
  });
  if (!ev || ev.kind !== "COMANDA_REENVIO" || ev.uploadedById !== session!.user.id || ev.wrongOrder) {
    return NextResponse.json({ error: "FOTO_INVALIDA", message: "Foto inválida. Envie de novo." }, { status: 400 });
  }

  let leitura = ev.aiRead as any;
  if (!leitura) {
    const recentes = await prisma.evidence.count({ where: { uploadedById: session!.user.id, aiReadAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } } });
    if (recentes >= LIMITE_POR_HORA) {
      return NextResponse.json({ error: "LIMITE", message: "Muitas leituras na última hora. Preencha manualmente." }, { status: 429 });
    }
    leitura = await lerProdutosComanda({ base64: Buffer.from(ev.data).toString("base64"), mimeType: ev.mimeType as "image/jpeg" | "image/png" | "image/webp" });
    await prisma.evidence.update({ where: { id: ev.id }, data: { aiRead: leitura, aiReadAt: new Date() } });
  }
  return NextResponse.json({ leitura });
}
