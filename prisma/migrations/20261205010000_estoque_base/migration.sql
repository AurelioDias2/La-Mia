-- CreateEnum
CREATE TYPE "StockAccessLevel" AS ENUM ('OPERADOR', 'PRODUCAO', 'GESTOR');

-- CreateEnum
CREATE TYPE "StockItemType" AS ENUM ('INGREDIENTE', 'EMBALAGEM', 'MERCADORIA', 'PRODUTO_FABRICADO');

-- CreateEnum
CREATE TYPE "StockUnit" AS ENUM ('KG', 'G', 'L', 'ML', 'UN');

-- CreateEnum
CREATE TYPE "StockLotStatus" AS ENUM ('UTIL', 'QUARENTENA', 'DESCARTADO');

-- CreateEnum
CREATE TYPE "StockMovementKind" AS ENUM ('ENTRADA', 'SAIDA', 'TRANSFERENCIA', 'AJUSTE_INVENTARIO', 'PRODUCAO_CONSUMO', 'PRODUCAO_ENTRADA', 'ESTORNO');

-- CreateEnum
CREATE TYPE "StockReservationStatus" AS ENUM ('ATIVA', 'CONSUMIDA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "StockProductionStatus" AS ENUM ('PLANEJADA', 'APROVADA', 'PENDENTE_FALTA', 'CONCLUIDA', 'CANCELADA', 'ESTORNADA');

-- CreateEnum
CREATE TYPE "StockPurchaseStatus" AS ENUM ('RASCUNHO', 'PEDIDO', 'PARCIAL', 'RECEBIDO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "StockCountStatus" AS ENUM ('ABERTA', 'EM_REVISAO', 'APLICADA', 'CANCELADA');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "stockAccess" "StockAccessLevel";

-- CreateTable
CREATE TABLE "stock_locations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_suppliers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contact" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "notes" TEXT,
    "leadTimeDays" INTEGER NOT NULL DEFAULT 3,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sourceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_items" (
    "id" TEXT NOT NULL,
    "internalCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "searchText" TEXT NOT NULL DEFAULT '',
    "aliases" TEXT[],
    "type" "StockItemType" NOT NULL,
    "unit" "StockUnit" NOT NULL,
    "category" TEXT,
    "costCents" INTEGER,
    "minQty" DECIMAL(18,4),
    "targetQty" DECIMAL(18,4),
    "safetyQty" DECIMAL(18,4),
    "controlled" BOOLEAN NOT NULL DEFAULT true,
    "trackLots" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sourceId" TEXT,
    "variantOfId" TEXT,
    "preferredSupplierId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_item_codes" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'EAN',

    CONSTRAINT "stock_item_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_photos" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "thumb" BYTEA NOT NULL,
    "mimeType" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_packagings" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "stock_packagings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_supplier_items" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "priceCents" INTEGER,
    "leadTimeDays" INTEGER,
    "packagingId" TEXT,
    "minOrderQty" DECIMAL(18,4),
    "preferred" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "stock_supplier_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_lots" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "expiresAt" DATE,
    "status" "StockLotStatus" NOT NULL DEFAULT 'UTIL',
    "producedByOrderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "lotId" TEXT,
    "kind" "StockMovementKind" NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "reason" TEXT,
    "origin" TEXT,
    "note" TEXT,
    "costCents" INTEGER,
    "operationalDate" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "idempotencyKey" TEXT,
    "reversesId" TEXT,
    "groupId" TEXT,
    "refType" TEXT,
    "refId" TEXT,
    "purchaseLineId" TEXT,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_reservations" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "status" "StockReservationStatus" NOT NULL DEFAULT 'ATIVA',
    "orderId" TEXT NOT NULL,
    "neededOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_recipes" (
    "id" TEXT NOT NULL,
    "productItemId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_recipes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_recipe_versions" (
    "id" TEXT NOT NULL,
    "recipeId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "yieldQty" DECIMAL(18,4) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "stock_recipe_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_recipe_lines" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "stock_recipe_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_production_orders" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "versionId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "batches" INTEGER NOT NULL,
    "plannedYield" DECIMAL(18,4) NOT NULL,
    "plannedFor" DATE NOT NULL,
    "status" "StockProductionStatus" NOT NULL DEFAULT 'PLANEJADA',
    "shortage" JSONB,
    "actualYield" DECIMAL(18,4),
    "varianceReason" TEXT,
    "producedLotId" TEXT,
    "idempotencyKey" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "concludedAt" TIMESTAMP(3),
    "concludedById" TEXT,
    "note" TEXT,

    CONSTRAINT "stock_production_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_production_lines" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "plannedQty" DECIMAL(18,4) NOT NULL,
    "actualQty" DECIMAL(18,4),

    CONSTRAINT "stock_production_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_purchase_orders" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "supplierId" TEXT NOT NULL,
    "status" "StockPurchaseStatus" NOT NULL DEFAULT 'RASCUNHO',
    "expectedAt" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "stock_purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_purchase_lines" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "orderedQty" DECIMAL(18,4) NOT NULL,
    "packagingId" TEXT,
    "unitCostCents" INTEGER,
    "receivedQty" DECIMAL(18,4) NOT NULL DEFAULT 0,

    CONSTRAINT "stock_purchase_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_counts" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "locationId" TEXT NOT NULL,
    "category" TEXT,
    "status" "StockCountStatus" NOT NULL DEFAULT 'ABERTA',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "appliedAt" TIMESTAMP(3),
    "appliedById" TEXT,

    CONSTRAINT "stock_counts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_count_lines" (
    "id" TEXT NOT NULL,
    "countId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "expectedQty" DECIMAL(18,4) NOT NULL,
    "countedQty" DECIMAL(18,4),
    "needsRecount" BOOLEAN NOT NULL DEFAULT false,
    "approved" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "stock_count_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_imports" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT,
    "fileHash" TEXT NOT NULL,
    "userId" TEXT,
    "summary" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_imports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_locations_name_key" ON "stock_locations"("name");

-- CreateIndex
CREATE UNIQUE INDEX "stock_suppliers_name_key" ON "stock_suppliers"("name");

-- CreateIndex
CREATE UNIQUE INDEX "stock_suppliers_sourceId_key" ON "stock_suppliers"("sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_items_internalCode_key" ON "stock_items"("internalCode");

-- CreateIndex
CREATE UNIQUE INDEX "stock_items_sourceId_key" ON "stock_items"("sourceId");

-- CreateIndex
CREATE INDEX "stock_items_type_idx" ON "stock_items"("type");

-- CreateIndex
CREATE INDEX "stock_items_active_idx" ON "stock_items"("active");

-- CreateIndex
CREATE UNIQUE INDEX "stock_item_codes_code_key" ON "stock_item_codes"("code");

-- CreateIndex
CREATE INDEX "stock_item_codes_itemId_idx" ON "stock_item_codes"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_photos_itemId_key" ON "stock_photos"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_packagings_itemId_name_key" ON "stock_packagings"("itemId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "stock_supplier_items_supplierId_itemId_key" ON "stock_supplier_items"("supplierId", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_lots_itemId_code_key" ON "stock_lots"("itemId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_idempotencyKey_key" ON "stock_movements"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_reversesId_key" ON "stock_movements"("reversesId");

-- CreateIndex
CREATE INDEX "stock_movements_itemId_locationId_idx" ON "stock_movements"("itemId", "locationId");

-- CreateIndex
CREATE INDEX "stock_movements_operationalDate_idx" ON "stock_movements"("operationalDate");

-- CreateIndex
CREATE INDEX "stock_movements_refType_refId_idx" ON "stock_movements"("refType", "refId");

-- CreateIndex
CREATE INDEX "stock_movements_createdAt_idx" ON "stock_movements"("createdAt");

-- CreateIndex
CREATE INDEX "stock_reservations_itemId_status_idx" ON "stock_reservations"("itemId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_recipes_productItemId_key" ON "stock_recipes"("productItemId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_recipe_versions_recipeId_version_key" ON "stock_recipe_versions"("recipeId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "stock_production_orders_number_key" ON "stock_production_orders"("number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_production_orders_idempotencyKey_key" ON "stock_production_orders"("idempotencyKey");

-- CreateIndex
CREATE INDEX "stock_production_orders_status_idx" ON "stock_production_orders"("status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_purchase_orders_number_key" ON "stock_purchase_orders"("number");

-- CreateIndex
CREATE INDEX "stock_purchase_orders_status_idx" ON "stock_purchase_orders"("status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_counts_number_key" ON "stock_counts"("number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_count_lines_countId_itemId_key" ON "stock_count_lines"("countId", "itemId");

-- AddForeignKey
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_variantOfId_fkey" FOREIGN KEY ("variantOfId") REFERENCES "stock_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_preferredSupplierId_fkey" FOREIGN KEY ("preferredSupplierId") REFERENCES "stock_suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_item_codes" ADD CONSTRAINT "stock_item_codes_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stock_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_photos" ADD CONSTRAINT "stock_photos_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stock_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_packagings" ADD CONSTRAINT "stock_packagings_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stock_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_supplier_items" ADD CONSTRAINT "stock_supplier_items_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "stock_suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_supplier_items" ADD CONSTRAINT "stock_supplier_items_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stock_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_supplier_items" ADD CONSTRAINT "stock_supplier_items_packagingId_fkey" FOREIGN KEY ("packagingId") REFERENCES "stock_packagings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stock_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "stock_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "stock_lots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "stock_movements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_purchaseLineId_fkey" FOREIGN KEY ("purchaseLineId") REFERENCES "stock_purchase_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "stock_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "stock_production_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipes" ADD CONSTRAINT "stock_recipes_productItemId_fkey" FOREIGN KEY ("productItemId") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_versions" ADD CONSTRAINT "stock_recipe_versions_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "stock_recipes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_lines" ADD CONSTRAINT "stock_recipe_lines_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "stock_recipe_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_lines" ADD CONSTRAINT "stock_recipe_lines_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_production_orders" ADD CONSTRAINT "stock_production_orders_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "stock_recipe_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_production_orders" ADD CONSTRAINT "stock_production_orders_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "stock_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_production_lines" ADD CONSTRAINT "stock_production_lines_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "stock_production_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_production_lines" ADD CONSTRAINT "stock_production_lines_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_purchase_orders" ADD CONSTRAINT "stock_purchase_orders_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "stock_suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_purchase_lines" ADD CONSTRAINT "stock_purchase_lines_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "stock_purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_purchase_lines" ADD CONSTRAINT "stock_purchase_lines_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_purchase_lines" ADD CONSTRAINT "stock_purchase_lines_packagingId_fkey" FOREIGN KEY ("packagingId") REFERENCES "stock_packagings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "stock_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_countId_fkey" FOREIGN KEY ("countId") REFERENCES "stock_counts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

