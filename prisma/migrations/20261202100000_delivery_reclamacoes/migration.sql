-- CreateEnum
CREATE TYPE "ComplaintType" AS ENUM ('PRODUTO_ERRADO', 'CORPO_ESTRANHO', 'QUALIDADE', 'ATRASO', 'ATENDIMENTO', 'EMBALAGEM', 'OUTRA');

-- CreateEnum
CREATE TYPE "ComplaintResolution" AS ENUM ('SOLUCIONADO', 'NAO_SOLUCIONADO');

-- CreateEnum
CREATE TYPE "CustomerMood" AS ENUM ('TRANQUILO', 'CHATEADO');

-- CreateTable
CREATE TABLE "complaints" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "type" "ComplaintType" NOT NULL,
    "description" TEXT NOT NULL,
    "customerName" TEXT,
    "orderNumber" TEXT,
    "evidenceId" TEXT NOT NULL,
    "resolution" "ComplaintResolution",
    "customerMood" "CustomerMood",
    "resolutionNote" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "status" "DeliveryOrderStatus" NOT NULL DEFAULT 'ATIVO',
    "cancelReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaints_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "complaints_evidenceId_key" ON "complaints"("evidenceId");

-- CreateIndex
CREATE INDEX "complaints_shiftId_createdAt_idx" ON "complaints"("shiftId", "createdAt");

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

