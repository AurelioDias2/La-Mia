-- CreateEnum
CREATE TYPE "PendencyKind" AS ENUM ('DINHEIRO', 'MAQUININHA', 'COMANDA', 'PRESTAR_CONTA');

-- CreateEnum
CREATE TYPE "PendencyStatus" AS ENUM ('ABERTA', 'RESOLVIDA', 'BAIXADA');

-- AlterTable
ALTER TABLE "cash_movements" ADD COLUMN     "pendencyId" TEXT;

-- CreateTable
CREATE TABLE "motoboy_pendencies" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "motoboyId" TEXT NOT NULL,
    "kind" "PendencyKind" NOT NULL,
    "status" "PendencyStatus" NOT NULL DEFAULT 'ABERTA',
    "amountCents" INTEGER,
    "orderRef" TEXT,
    "assignmentId" TEXT,
    "description" TEXT NOT NULL,
    "auto" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolutionNote" TEXT,

    CONSTRAINT "motoboy_pendencies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "motoboy_pendencies_status_motoboyId_idx" ON "motoboy_pendencies"("status", "motoboyId");

-- CreateIndex
CREATE INDEX "motoboy_pendencies_shiftId_idx" ON "motoboy_pendencies"("shiftId");

-- AddForeignKey
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_pendencyId_fkey" FOREIGN KEY ("pendencyId") REFERENCES "motoboy_pendencies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_pendencies" ADD CONSTRAINT "motoboy_pendencies_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_pendencies" ADD CONSTRAINT "motoboy_pendencies_motoboyId_fkey" FOREIGN KEY ("motoboyId") REFERENCES "motoboys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

