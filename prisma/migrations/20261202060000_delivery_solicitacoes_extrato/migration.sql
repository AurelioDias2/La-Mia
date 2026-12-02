-- CreateEnum
CREATE TYPE "ChangeRequestStatus" AS ENUM ('PENDENTE', 'APROVADA', 'RECUSADA');

-- AlterTable
ALTER TABLE "motoboy_closings" ADD COLUMN     "cardReportEvidenceId" TEXT,
ADD COLUMN     "cardTotalCents" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "delivery_change_requests" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" "ChangeRequestStatus" NOT NULL DEFAULT 'PENDENTE',
    "requestedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,

    CONSTRAINT "delivery_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "delivery_change_requests_status_createdAt_idx" ON "delivery_change_requests"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "motoboy_closings_cardReportEvidenceId_key" ON "motoboy_closings"("cardReportEvidenceId");

-- AddForeignKey
ALTER TABLE "motoboy_closings" ADD CONSTRAINT "motoboy_closings_cardReportEvidenceId_fkey" FOREIGN KEY ("cardReportEvidenceId") REFERENCES "evidences"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Uma solicitação PENDENTE por lançamento (evita pedido repetido).
CREATE UNIQUE INDEX "delivery_change_requests_pending_unique" ON "delivery_change_requests"("targetType", "targetId") WHERE "status" = 'PENDENTE';
