import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDelivery } from "@/lib/session";
import { naoAutorizado, tratarErroDelivery } from "@/lib/delivery-http";
import { TAMANHO_MAXIMO_BYTES, TIPOS_EVIDENCIA, salvarEvidencia, type TipoEvidencia } from "@/lib/storage";

// POST /api/delivery/evidence  (multipart: file, kind)
// Guarda a foto e devolve o id — a tela manda esse id no lançamento, e o
// servidor confere (tipo, dono, uso único) antes de aceitar.
export async function POST(req: Request) {
  const { session, error } = await requireDelivery();
  if (error) return naoAutorizado();

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const kind = form?.get("kind");
  if (!(file instanceof File) || typeof kind !== "string" || !TIPOS_EVIDENCIA.includes(kind as TipoEvidencia)) {
    return NextResponse.json({ error: "REQUISICAO_INVALIDA", message: "Envie a foto." }, { status: 400 });
  }
  if (file.size > TAMANHO_MAXIMO_BYTES) {
    return NextResponse.json({ error: "FOTO_INVALIDA", message: "Foto grande demais (máx. 4MB)." }, { status: 413 });
  }

  try {
    const ev = await salvarEvidencia(prisma, {
      kind: kind as TipoEvidencia,
      data: Buffer.from(await file.arrayBuffer()),
      uploadedById: session!.user.id,
    });
    return NextResponse.json(ev, { status: 201 });
  } catch (e) {
    return tratarErroDelivery(e);
  }
}
