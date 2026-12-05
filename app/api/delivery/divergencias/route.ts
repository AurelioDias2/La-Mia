import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { lerCorpo, naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { decidirDivergenciaSchema } from "@/lib/delivery-validations";
import { decidirDivergencia, divergenciasPendentes } from "@/lib/delivery-divergencia";
import { parseBRL } from "@/lib/money";

// Divergências (o motoboy disse um valor, o sistema calculou outro) esperando a decisão da Administração, de todos os dias.
export async function GET() {
  const { error } = await requireDelivery();
  if (error) return naoAutorizado();
  try {
    return NextResponse.json({ pendentes: await divergenciasPendentes(prisma) });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}

// Só a Administração decide: aprovar o valor do motoboy, manter o do sistema ou definir outro.
export async function POST(req: Request) {
  const r = await requireDelivery();
  if (r.error) return naoAutorizado();
  if (r.level !== "ADMIN") return NextResponse.json({ error: "SO_ADMINISTRACAO", message: "Só a Administração decide a divergência do motoboy." }, { status: 403 });
  const lido = await lerCorpo(req, decidirDivergenciaSchema);
  if (lido.resposta) return lido.resposta;
  let totalCents: number | undefined;
  if (lido.data.decisao === "AJUSTAR") {
    const t = lido.data.total ? parseBRL(lido.data.total) : null;
    if (t === null) return NextResponse.json({ error: "VALOR_INVALIDO", message: "Digite quanto o motoboy fez no dia." }, { status: 400 });
    totalCents = t;
  }
  try {
    await prisma.$transaction((tx) => decidirDivergencia(tx, { userId: r.session!.user.id, closingId: lido.data.closingId, decisao: lido.data.decisao, totalCents, nota: lido.data.nota }));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
