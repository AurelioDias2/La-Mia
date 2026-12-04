import { prisma } from "@/lib/prisma";
import { rota, transacao } from "@/lib/estoque-http";
import { perdaSchema } from "@/lib/estoque-validations";
import { listarPerdas, MOTIVOS_PERDA, registrarPerda, ROTULO_PERDA } from "@/lib/estoque-perdas";
import { podeGerir, veCustos } from "@/lib/estoque-permissoes";
import { erro } from "@/lib/estoque-core";

const FOTOS = ["image/jpeg", "image/png", "image/webp"];
export const GET = rota("OPERADOR", null, async ({ url, nivel, userId }) => {
  const g = (k: string) => url.searchParams.get(k) || null;
  const r = await listarPerdas(prisma, { status: g("status"), de: g("de"), ate: g("ate"), motivo: g("motivo"), itemId: g("itemId"), sectorId: g("setor"), userId: podeGerir(nivel) ? g("usuario") : userId }, veCustos(nivel));
  return { ...r, motivos: MOTIVOS_PERDA.map((m) => ({ id: m, nome: ROTULO_PERDA[m] })) };
});
export const POST = rota("OPERADOR", perdaSchema, async ({ data, userId, nivel }) => {
  let photo: Buffer | null = null;
  if (data.photoBase64) {
    if (!data.photoMime || !FOTOS.includes(data.photoMime)) throw erro("FOTO_INVALIDA", "A foto precisa ser JPG, PNG ou WebP.");
    photo = Buffer.from(data.photoBase64, "base64");
    if (photo.length > 3 * 1024 * 1024) throw erro("FOTO_GRANDE", "A foto passa de 3 MB.");
  }
  return transacao((tx) => registrarPerda(tx, { userId, gestor: podeGerir(nivel), itemId: data.itemId, quantity: data.quantity, unit: data.unit, reason: data.reason, note: data.note, lotId: data.lotId, locationId: data.locationId, dia: data.dia, photo, photoMime: photo ? data.photoMime : null }));
});
