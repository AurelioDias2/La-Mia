import sharp from "sharp";
import { detectarImagem } from "@/lib/storage";
import { erro, type Tx } from "@/lib/estoque-core";

/** Foto do item: reduz (máx. 1000px) e guarda também uma miniatura pra lista ficar leve. */
export async function salvarFotoDoItem(tx: Tx, itemId: string, original: Buffer) {
  if (!original.length) throw erro("FOTO_INVALIDA", "Arquivo vazio.");
  if (original.length > 8 * 1024 * 1024) throw erro("FOTO_INVALIDA", "Foto grande demais (máx. 8MB).");
  if (!detectarImagem(original)) throw erro("FOTO_INVALIDA", "O arquivo não é uma foto válida (JPEG, PNG ou WebP).");
  const data = await sharp(original).rotate().resize({ width: 1000, height: 1000, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
  const thumb = await sharp(original).rotate().resize({ width: 160, height: 160, fit: "cover" }).jpeg({ quality: 70 }).toBuffer();
  await tx.stockPhoto.upsert({ where: { itemId }, update: { data, thumb, mimeType: "image/jpeg" }, create: { itemId, data, thumb, mimeType: "image/jpeg" } });
}
