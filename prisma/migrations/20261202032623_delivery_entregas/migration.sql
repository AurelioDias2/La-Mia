-- CreateEnum
CREATE TYPE "DeliverySource" AS ENUM ('IFOOD', 'MANUAL');

-- CreateEnum
CREATE TYPE "OrderReviewStatus" AS ENUM ('OK', 'PENDENTE', 'APROVADO');

-- CreateEnum
CREATE TYPE "DeliveryOrderStatus" AS ENUM ('ATIVO', 'CANCELADO');

-- AlterTable
ALTER TABLE "evidences" ADD COLUMN     "aiRead" JSONB,
ADD COLUMN     "aiReadAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "delivery_routes" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "motoboyId" TEXT NOT NULL,
    "departedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "returnedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,

    CONSTRAINT "delivery_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_orders" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "routeId" TEXT,
    "motoboyId" TEXT NOT NULL,
    "source" "DeliverySource" NOT NULL,
    "orderNumber" TEXT,
    "customerName" TEXT,
    "address" TEXT,
    "neighborhoodId" TEXT,
    "neighborhoodRaw" TEXT,
    "ifoodFeeCents" INTEGER,
    "internalFeeCents" INTEGER,
    "feeProvisional" BOOLEAN NOT NULL DEFAULT false,
    "manualReason" TEXT,
    "notes" TEXT,
    "evidenceId" TEXT NOT NULL,
    "fieldOrigin" JSONB NOT NULL,
    "reviewStatus" "OrderReviewStatus" NOT NULL DEFAULT 'OK',
    "reviewReasons" TEXT[],
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "status" "DeliveryOrderStatus" NOT NULL DEFAULT 'ATIVO',
    "cancelReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "delivery_routes_shiftId_motoboyId_idx" ON "delivery_routes"("shiftId", "motoboyId");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_orders_evidenceId_key" ON "delivery_orders"("evidenceId");

-- CreateIndex
CREATE INDEX "delivery_orders_shiftId_motoboyId_idx" ON "delivery_orders"("shiftId", "motoboyId");

-- CreateIndex
CREATE INDEX "delivery_orders_reviewStatus_idx" ON "delivery_orders"("reviewStatus");

-- AddForeignKey
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_motoboyId_fkey" FOREIGN KEY ("motoboyId") REFERENCES "motoboys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "delivery_routes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_motoboyId_fkey" FOREIGN KEY ("motoboyId") REFERENCES "motoboys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_neighborhoodId_fkey" FOREIGN KEY ("neighborhoodId") REFERENCES "neighborhoods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Trava anti-duplicidade: o mesmo pedido (origem + número) não pode ser
-- lançado duas vezes no mesmo expediente enquanto estiver ativo. Cancelado
-- libera o número (refazer o lançamento certo). Pedidos sem número não entram.
CREATE UNIQUE INDEX "delivery_orders_unique_active_order"
  ON "delivery_orders" ("shiftId", "source", "orderNumber")
  WHERE "status" = 'ATIVO' AND "orderNumber" IS NOT NULL;
