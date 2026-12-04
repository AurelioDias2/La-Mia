-- AlterTable
ALTER TABLE "stock_items" ADD COLUMN     "avgCostCents" INTEGER,
ADD COLUMN     "brand" TEXT,
ADD COLUMN     "criticalQty" DECIMAL(18,4),
ADD COLUMN     "defaultLocationId" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "lastCostCents" INTEGER,
ADD COLUMN     "leadTimeDays" INTEGER,
ADD COLUMN     "maxQty" DECIMAL(18,4),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "shelfLifeAfterOpeningDays" INTEGER,
ADD COLUMN     "storageCondition" TEXT,
ADD COLUMN     "subcategory" TEXT;

-- AlterTable
ALTER TABLE "stock_locations" ADD COLUMN     "isSector" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "parentId" TEXT;

-- AlterTable
ALTER TABLE "stock_lots" ADD COLUMN     "effectiveExpiresAt" DATE,
ADD COLUMN     "invoiceId" TEXT,
ADD COLUMN     "manufacturedAt" DATE,
ADD COLUMN     "openedAt" DATE,
ADD COLUMN     "parentLotId" TEXT,
ADD COLUMN     "receivedAt" DATE,
ADD COLUMN     "supplierName" TEXT,
ADD COLUMN     "unitCostCents" INTEGER;

-- CreateTable
CREATE TABLE "stock_invoices" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RASCUNHO',
    "readStatus" TEXT NOT NULL DEFAULT 'MANUAL',
    "supplierName" TEXT,
    "supplierCnpj" TEXT,
    "number" TEXT,
    "series" TEXT,
    "accessKey" TEXT,
    "issuedAt" DATE,
    "totalCents" INTEGER,
    "freightCents" INTEGER,
    "discountCents" INTEGER,
    "note" TEXT,
    "fileName" TEXT,
    "fileMime" TEXT,
    "fileData" BYTEA,
    "fileHash" TEXT,
    "lowConfidence" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "divergence" TEXT,
    "duplicateOfId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectedById" TEXT,
    "effectedAt" TIMESTAMP(3),
    "locationId" TEXT,

    CONSTRAINT "stock_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_invoice_lines" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "supplierCode" TEXT,
    "ean" TEXT,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit" TEXT,
    "unitPriceCents" INTEGER,
    "totalCents" INTEGER,
    "itemId" TEXT,
    "receivedQty" DECIMAL(18,4),
    "checked" BOOLEAN NOT NULL DEFAULT false,
    "lots" JSONB,
    "lowConfidence" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "divergenceNote" TEXT,

    CONSTRAINT "stock_invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_invoice_links" (
    "id" TEXT NOT NULL,
    "supplierCnpj" TEXT NOT NULL DEFAULT '',
    "key" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_invoice_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_corrections" (
    "id" TEXT NOT NULL,
    "movementId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "correctQty" DECIMAL(18,4),
    "correctNote" TEXT,
    "reason" TEXT NOT NULL,
    "observation" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "resultMovementIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_losses" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "lotId" TEXT,
    "locationId" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "costCents" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'EFETIVADA',
    "photo" BYTEA,
    "photoMime" TEXT,
    "sectorId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "operationalDate" DATE NOT NULL,

    CONSTRAINT "stock_losses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_daily_closings" (
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "locationId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CONCLUIDA',
    "itemsCount" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "closedById" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_daily_closings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_drafts" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_notification_reads" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_notification_reads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "stock_settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_invoices_accessKey_key" ON "stock_invoices"("accessKey");

-- CreateIndex
CREATE INDEX "stock_invoices_status_idx" ON "stock_invoices"("status");

-- CreateIndex
CREATE INDEX "stock_invoices_supplierCnpj_number_series_idx" ON "stock_invoices"("supplierCnpj", "number", "series");

-- CreateIndex
CREATE INDEX "stock_invoices_fileHash_idx" ON "stock_invoices"("fileHash");

-- CreateIndex
CREATE INDEX "stock_invoice_lines_invoiceId_idx" ON "stock_invoice_lines"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_invoice_links_supplierCnpj_key_key" ON "stock_invoice_links"("supplierCnpj", "key");

-- CreateIndex
CREATE INDEX "stock_corrections_status_createdAt_idx" ON "stock_corrections"("status", "createdAt");

-- CreateIndex
CREATE INDEX "stock_losses_status_createdAt_idx" ON "stock_losses"("status", "createdAt");

-- CreateIndex
CREATE INDEX "stock_losses_operationalDate_idx" ON "stock_losses"("operationalDate");

-- CreateIndex
CREATE UNIQUE INDEX "stock_daily_closings_day_locationId_key" ON "stock_daily_closings"("day", "locationId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_drafts_kind_userId_scope_key" ON "stock_drafts"("kind", "userId", "scope");

-- CreateIndex
CREATE UNIQUE INDEX "stock_notification_reads_userId_key_key" ON "stock_notification_reads"("userId", "key");

-- AddForeignKey
ALTER TABLE "stock_locations" ADD CONSTRAINT "stock_locations_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "stock_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_parentLotId_fkey" FOREIGN KEY ("parentLotId") REFERENCES "stock_lots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_invoice_lines" ADD CONSTRAINT "stock_invoice_lines_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "stock_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_daily_closings" ADD CONSTRAINT "stock_daily_closings_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "stock_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

