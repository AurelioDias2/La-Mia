-- CreateEnum
CREATE TYPE "ClosingStatus" AS ENUM ('ATIVO', 'ANULADO');

-- CreateEnum
CREATE TYPE "PaymentKind" AS ENUM ('PAGAMENTO', 'ADIANTAMENTO');

-- CreateEnum
CREATE TYPE "PaymentCycle" AS ENUM ('SEG_QUI', 'SEX_DOM', 'SEMANA', 'PERSONALIZADO');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('PIX', 'DINHEIRO');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('ATIVO', 'ESTORNADO');

-- AlterEnum
ALTER TYPE "CashMovementCategory" ADD VALUE 'TROCO_ENTREGA';

-- CreateTable
CREATE TABLE "motoboy_closings" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "motoboyId" TEXT NOT NULL,
    "siteCount" INTEGER NOT NULL DEFAULT 0,
    "siteFeesCents" INTEGER NOT NULL DEFAULT 0,
    "siteReportEvidenceId" TEXT,
    "ifoodCount" INTEGER NOT NULL DEFAULT 0,
    "ifoodFeesCents" INTEGER NOT NULL DEFAULT 0,
    "manualCount" INTEGER NOT NULL DEFAULT 0,
    "manualFeesCents" INTEGER NOT NULL DEFAULT 0,
    "reentregaCents" INTEGER NOT NULL DEFAULT 0,
    "retornoCents" INTEGER NOT NULL DEFAULT 0,
    "extrasCents" INTEGER NOT NULL DEFAULT 0,
    "calculatedCents" INTEGER NOT NULL,
    "reportedCents" INTEGER NOT NULL,
    "divergenceCents" INTEGER NOT NULL,
    "divergenceReason" TEXT,
    "cashHandedCents" INTEGER NOT NULL DEFAULT 0,
    "cashMovementId" TEXT,
    "notes" TEXT,
    "status" "ClosingStatus" NOT NULL DEFAULT 'ATIVO',
    "annulReason" TEXT,
    "annulledAt" TIMESTAMP(3),
    "annulledById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "motoboy_closings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "motoboy_payments" (
    "id" TEXT NOT NULL,
    "motoboyId" TEXT NOT NULL,
    "kind" "PaymentKind" NOT NULL,
    "cycle" "PaymentCycle" NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "earnedCents" INTEGER NOT NULL,
    "paidBeforeCents" INTEGER NOT NULL,
    "note" TEXT,
    "evidenceId" TEXT NOT NULL,
    "cashMovementId" TEXT,
    "status" "PaymentStatus" NOT NULL DEFAULT 'ATIVO',
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversalReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "motoboy_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "motoboy_closings_siteReportEvidenceId_key" ON "motoboy_closings"("siteReportEvidenceId");

-- CreateIndex
CREATE UNIQUE INDEX "motoboy_closings_cashMovementId_key" ON "motoboy_closings"("cashMovementId");

-- CreateIndex
CREATE INDEX "motoboy_closings_shiftId_motoboyId_idx" ON "motoboy_closings"("shiftId", "motoboyId");

-- CreateIndex
CREATE UNIQUE INDEX "motoboy_payments_evidenceId_key" ON "motoboy_payments"("evidenceId");

-- CreateIndex
CREATE UNIQUE INDEX "motoboy_payments_cashMovementId_key" ON "motoboy_payments"("cashMovementId");

-- CreateIndex
CREATE INDEX "motoboy_payments_motoboyId_periodStart_periodEnd_idx" ON "motoboy_payments"("motoboyId", "periodStart", "periodEnd");

-- AddForeignKey
ALTER TABLE "motoboy_closings" ADD CONSTRAINT "motoboy_closings_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_closings" ADD CONSTRAINT "motoboy_closings_motoboyId_fkey" FOREIGN KEY ("motoboyId") REFERENCES "motoboys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_closings" ADD CONSTRAINT "motoboy_closings_siteReportEvidenceId_fkey" FOREIGN KEY ("siteReportEvidenceId") REFERENCES "evidences"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_closings" ADD CONSTRAINT "motoboy_closings_cashMovementId_fkey" FOREIGN KEY ("cashMovementId") REFERENCES "cash_movements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_payments" ADD CONSTRAINT "motoboy_payments_motoboyId_fkey" FOREIGN KEY ("motoboyId") REFERENCES "motoboys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_payments" ADD CONSTRAINT "motoboy_payments_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_payments" ADD CONSTRAINT "motoboy_payments_cashMovementId_fkey" FOREIGN KEY ("cashMovementId") REFERENCES "cash_movements"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Um fechamento ATIVO por motoboy/expediente (anulado pode ser refeito).
CREATE UNIQUE INDEX "motoboy_closings_active_unique" ON "motoboy_closings"("shiftId", "motoboyId") WHERE "status" = 'ATIVO';
