import { createHash } from "crypto";
import { Prisma, PrismaClient } from "@prisma/client";

type Tx = PrismaClient | Prisma.TransactionClient;

// Tipos de comprovante aceitos (cresce conforme os módulos do Delivery).
export const TIPOS_EVIDENCIA = ["CAIXA_ABERTURA", "CAIXA_MOVIMENTO", "CAIXA_FECHAMENTO", "COMANDA", "COMANDA_REENVIO", "RETORNO", "TAXA_EXTRA", "RELATORIO_SITE", "EXTRATO_MAQUININHA", "PAGAMENTO_MOTOBOY", "RECLAMACAO"] as const;
export type TipoEvidencia = (typeof TIPOS_EVIDENCIA)[number];

// Vercel limita o corpo da requisição a ~4,5MB; a tela já reduz a foto antes
// de enviar (~300KB), então 4MB é folga.
export const TAMANHO_MAXIMO_BYTES = 4 * 1024 * 1024;

/** Confere o conteúdo de verdade (não só o Content-Type declarado). */
export function detectarImagem(buf: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP")
    return "image/webp";
  return null;
}

export class EvidenciaInvalidaError extends Error {}

export async function salvarEvidencia(
  tx: Tx,
  params: { kind: TipoEvidencia; data: Buffer; uploadedById: string }
) {
  if (params.data.length === 0) throw new EvidenciaInvalidaError("Arquivo vazio.");
  if (params.data.length > TAMANHO_MAXIMO_BYTES) throw new EvidenciaInvalidaError("Foto grande demais (máx. 4MB).");
  const mimeType = detectarImagem(params.data);
  if (!mimeType) throw new EvidenciaInvalidaError("O arquivo enviado não é uma foto válida (JPEG, PNG ou WebP).");

  return tx.evidence.create({
    data: {
      kind: params.kind,
      mimeType,
      sizeBytes: params.data.length,
      sha256: createHash("sha256").update(params.data).digest("hex"),
      data: params.data,
      uploadedById: params.uploadedById,
    },
    select: { id: true, kind: true, mimeType: true, sizeBytes: true, createdAt: true },
  });
}
