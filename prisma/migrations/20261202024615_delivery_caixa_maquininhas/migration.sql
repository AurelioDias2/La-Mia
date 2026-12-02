-- CreateEnum
CREATE TYPE "CashMovementKind" AS ENUM ('ENTRADA', 'SAIDA');

-- CreateEnum
CREATE TYPE "CashMovementCategory" AS ENUM ('PEDIDO_DINHEIRO', 'DINHEIRO_MOTOBOY', 'SUPRIMENTO', 'TROCO', 'OUTRA_ENTRADA', 'PAGAMENTO_MOTOBOY', 'COMPRA_MATERIAL', 'FORNECEDOR', 'REEMBOLSO_CLIENTE', 'RETIRADA_ADMIN', 'SANGRIA', 'ADIANTAMENTO', 'OUTRA_DESPESA');

-- CreateEnum
CREATE TYPE "CashMovementStatus" AS ENUM ('ATIVO', 'ESTORNADO');

-- AlterTable
ALTER TABLE "delivery_shifts" ADD COLUMN     "expectedOpeningCents" INTEGER,
ADD COLUMN     "openingDivergenceNote" TEXT;

-- CreateTable
CREATE TABLE "cash_movements" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "kind" "CashMovementKind" NOT NULL,
    "category" "CashMovementCategory" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "party" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "motoboyId" TEXT,
    "orderRef" TEXT,
    "evidenceId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "CashMovementStatus" NOT NULL DEFAULT 'ATIVO',
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversalReason" TEXT,

    CONSTRAINT "cash_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_closings" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "countedCents" INTEGER NOT NULL,
    "expectedCents" INTEGER NOT NULL,
    "divergenceCents" INTEGER NOT NULL,
    "divergenceReason" TEXT,
    "notes" TEXT,
    "evidenceId" TEXT NOT NULL,
    "closedById" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reopenedAt" TIMESTAMP(3),
    "reopenedById" TEXT,
    "reopenReason" TEXT,

    CONSTRAINT "cash_closings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_machines" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "operator" TEXT,
    "serialNumber" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "card_machines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_machine_assignments" (
    "id" TEXT NOT NULL,
    "machineId" TEXT NOT NULL,
    "motoboyId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "handedOutAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handedOutById" TEXT NOT NULL,
    "returnedAt" TIMESTAMP(3),
    "returnedById" TEXT,
    "notes" TEXT,

    CONSTRAINT "card_machine_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cash_movements_evidenceId_key" ON "cash_movements"("evidenceId");

-- CreateIndex
CREATE INDEX "cash_movements_shiftId_createdAt_idx" ON "cash_movements"("shiftId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "cash_closings_evidenceId_key" ON "cash_closings"("evidenceId");

-- CreateIndex
CREATE INDEX "cash_closings_shiftId_idx" ON "cash_closings"("shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "card_machines_label_key" ON "card_machines"("label");

-- CreateIndex
CREATE INDEX "card_machine_assignments_shiftId_idx" ON "card_machine_assignments"("shiftId");

-- CreateIndex
CREATE INDEX "card_machine_assignments_machineId_returnedAt_idx" ON "card_machine_assignments"("machineId", "returnedAt");

-- AddForeignKey
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_closings" ADD CONSTRAINT "cash_closings_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_closings" ADD CONSTRAINT "cash_closings_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_machine_assignments" ADD CONSTRAINT "card_machine_assignments_machineId_fkey" FOREIGN KEY ("machineId") REFERENCES "card_machines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_machine_assignments" ADD CONSTRAINT "card_machine_assignments_motoboyId_fkey" FOREIGN KEY ("motoboyId") REFERENCES "motoboys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_machine_assignments" ADD CONSTRAINT "card_machine_assignments_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Travas que o Prisma não expressa no schema (índices únicos PARCIAIS):
-- 1) uma maquininha só pode estar com UM motoboy por vez;
-- 2) um expediente só pode ter UM fechamento de caixa ativo (não reaberto).
CREATE UNIQUE INDEX "card_machine_assignments_one_open_per_machine"
  ON "card_machine_assignments" ("machineId") WHERE "returnedAt" IS NULL;
CREATE UNIQUE INDEX "cash_closings_one_active_per_shift"
  ON "cash_closings" ("shiftId") WHERE "reopenedAt" IS NULL;
