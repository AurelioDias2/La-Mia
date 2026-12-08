import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { iaLigada } from "@/lib/ia-config";
import { lerCorpo, naoAutorizado } from "@/lib/delivery-http";
import { lerComandaSchema } from "@/lib/delivery-validations";
import { lerComanda } from "@/lib/comanda-ia";
import { buscarBairros, bairroExato } from "@/lib/bairros";

const LIMITE_POR_HORA = 150; // trava de custo: leitura é paga por foto

// Lê a comanda com IA (no servidor — a chave nunca vai pro navegador) e guarda o
// resultado ORIGINAL junto da foto. Falha da IA nunca vira erro: devolve
// status FALHOU e a tela segue pro preenchimento manual.
export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();
  // IA desligada: a tela segue 100% manual (a foto continua obrigatória).
  if (!iaLigada()) { console.warn("[leitura-ia] desligada: LEITURA_IA_ATIVA não está como true neste ambiente"); return NextResponse.json({ desligada: true, leitura: null }); }
  if (!process.env.ANTHROPIC_API_KEY) console.warn("[leitura-ia] ANTHROPIC_API_KEY ausente neste ambiente");
  const { data, resposta } = await lerCorpo(req, lerComandaSchema);
  if (resposta) return resposta;

  const ev = await prisma.evidence.findUnique({ where: { id: data.evidenceId }, include: { deliveryOrder: { select: { id: true } } } });
  if (!ev || ev.kind !== "COMANDA" || ev.uploadedById !== session!.user.id || ev.deliveryOrder) {
    return NextResponse.json({ error: "FOTO_INVALIDA", message: "Foto inválida. Envie de novo." }, { status: 400 });
  }

  let leitura = ev.aiRead as any;
  if (!leitura) {
    const recentes = await prisma.evidence.count({
      where: { uploadedById: session!.user.id, aiReadAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
    });
    if (recentes >= LIMITE_POR_HORA) {
      return NextResponse.json({ error: "LIMITE", message: "Muitas leituras na última hora. Preencha manualmente." }, { status: 429 });
    }
    leitura = await lerComanda({ base64: Buffer.from(ev.data).toString("base64"), mimeType: ev.mimeType as "image/jpeg" | "image/png" | "image/webp" });
    await prisma.evidence.update({ where: { id: ev.id }, data: { aiRead: leitura, aiReadAt: new Date() } });
  }

  const bairros = await prisma.neighborhood.findMany({ where: { active: true }, select: { id: true, name: true, aliases: true, internalFeeCents: true } });
  const texto = leitura.campos?.neighborhood as string | null;
  const exato = texto ? bairroExato(bairros, texto) : null;
  return NextResponse.json({
    leitura,
    bairro: {
      exatoId: exato?.id ?? null, // só quando há UM bairro igual; com dúvida a pessoa escolhe
      sugestoes: texto ? buscarBairros(bairros, texto).slice(0, 5).map(({ id, name, internalFeeCents }) => ({ id, name, internalFeeCents })) : [],
    },
  });
}
