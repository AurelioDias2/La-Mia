-- CreateEnum
CREATE TYPE "ModuleAccessLevel" AS ENUM ('OPERACIONAL', 'RESPONSAVEL');

-- CreateEnum
CREATE TYPE "PixKeyType" AS ENUM ('CPF', 'CNPJ', 'TELEFONE', 'EMAIL', 'ALEATORIA');

-- CreateEnum
CREATE TYPE "MotoboyModality" AS ENUM ('FIXO', 'EXTRA');

-- CreateEnum
CREATE TYPE "ShiftStatus" AS ENUM ('ABERTO', 'PENDENTE', 'FECHADO');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "deliveryAccess" "ModuleAccessLevel";

-- CreateTable
CREATE TABLE "motoboys" (
    "id" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "nickname" TEXT,
    "phone" TEXT,
    "modality" "MotoboyModality" NOT NULL DEFAULT 'FIXO',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "pixKeyType" "PixKeyType",
    "pixKey" TEXT,
    "pixHolderName" TEXT,
    "pixPendingReview" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "motoboys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "neighborhoods" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "aliases" TEXT[],
    "internalFeeCents" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "neighborhoods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "neighborhood_fee_history" (
    "id" TEXT NOT NULL,
    "neighborhoodId" TEXT NOT NULL,
    "feeCents" INTEGER NOT NULL,
    "changedById" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "neighborhood_fee_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidences" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededById" TEXT,

    CONSTRAINT "evidences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_shifts" (
    "id" TEXT NOT NULL,
    "businessDate" TIMESTAMP(3) NOT NULL,
    "status" "ShiftStatus" NOT NULL DEFAULT 'ABERTO',
    "openedById" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openingCashCents" INTEGER NOT NULL,
    "openingEvidenceId" TEXT NOT NULL,
    "openingNotes" TEXT,

    CONSTRAINT "delivery_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_shift_motoboys" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "motoboyId" TEXT NOT NULL,
    "addedById" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "addedLate" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "delivery_shift_motoboys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "neighborhoods_name_key" ON "neighborhoods"("name");

-- CreateIndex
CREATE INDEX "neighborhood_fee_history_neighborhoodId_changedAt_idx" ON "neighborhood_fee_history"("neighborhoodId", "changedAt");

-- CreateIndex
CREATE INDEX "evidences_kind_createdAt_idx" ON "evidences"("kind", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_shifts_businessDate_key" ON "delivery_shifts"("businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_shifts_openingEvidenceId_key" ON "delivery_shifts"("openingEvidenceId");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_shift_motoboys_shiftId_motoboyId_key" ON "delivery_shift_motoboys"("shiftId", "motoboyId");

-- AddForeignKey
ALTER TABLE "neighborhood_fee_history" ADD CONSTRAINT "neighborhood_fee_history_neighborhoodId_fkey" FOREIGN KEY ("neighborhoodId") REFERENCES "neighborhoods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_shifts" ADD CONSTRAINT "delivery_shifts_openingEvidenceId_fkey" FOREIGN KEY ("openingEvidenceId") REFERENCES "evidences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_shift_motoboys" ADD CONSTRAINT "delivery_shift_motoboys_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_shift_motoboys" ADD CONSTRAINT "delivery_shift_motoboys_motoboyId_fkey" FOREIGN KEY ("motoboyId") REFERENCES "motoboys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

