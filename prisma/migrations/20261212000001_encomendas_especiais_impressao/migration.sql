-- CreateEnum
CREATE TYPE "OrderSpecialType" AS ENUM ('PATROCINIO', 'PARCERIA', 'PAGO_DIRETO_DONA');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OrderPaymentMethod" ADD VALUE 'PATROCINIO';
ALTER TYPE "OrderPaymentMethod" ADD VALUE 'PARCERIA';
ALTER TYPE "OrderPaymentMethod" ADD VALUE 'DIRETO_DONA';
ALTER TYPE "OrderPaymentMethod" ADD VALUE 'NAO_INFORMADO';

-- AlterEnum
ALTER TYPE "OrderProductKind" ADD VALUE 'PERSONALIZADO';

-- AlterTable
ALTER TABLE "custom_orders" ADD COLUMN     "packaging" TEXT,
ADD COLUMN     "specialType" "OrderSpecialType";

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "ordersSpecial" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "order_prints" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "mode" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "batchId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_prints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_printer_config" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "printerName" TEXT,
    "connection" TEXT NOT NULL DEFAULT 'USB',
    "paperWidthMm" INTEGER NOT NULL DEFAULT 80,
    "autoCut" BOOLEAN NOT NULL DEFAULT true,
    "autoPrintOnCreate" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_printer_config_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "order_prints_orderId_createdAt_idx" ON "order_prints"("orderId", "createdAt");

-- AddForeignKey
ALTER TABLE "order_prints" ADD CONSTRAINT "order_prints_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "custom_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

