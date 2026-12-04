-- CreateTable
CREATE TABLE "stock_transfers" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "fromLocationId" TEXT NOT NULL,
    "toLocationId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SOLICITADA',
    "note" TEXT,
    "requestedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentById" TEXT,
    "sentAt" TIMESTAMP(3),
    "receivedById" TEXT,
    "receivedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "hasDivergence" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer_lines" (
    "id" TEXT NOT NULL,
    "transferId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "requestedQty" DECIMAL(18,4) NOT NULL,
    "sentQty" DECIMAL(18,4),
    "receivedQty" DECIMAL(18,4),
    "parts" JSONB,

    CONSTRAINT "stock_transfer_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_quotes" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "title" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ABERTA',
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "orderIds" TEXT[],

    CONSTRAINT "stock_quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_quote_items" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "chosenSupplierId" TEXT,

    CONSTRAINT "stock_quote_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_quote_offers" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "leadTimeDays" INTEGER,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_quote_offers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_number_key" ON "stock_transfers"("number");

-- CreateIndex
CREATE INDEX "stock_transfers_status_createdAt_idx" ON "stock_transfers"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "stock_quotes_number_key" ON "stock_quotes"("number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_quote_items_quoteId_itemId_key" ON "stock_quote_items"("quoteId", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_quote_offers_quoteId_itemId_supplierId_key" ON "stock_quote_offers"("quoteId", "itemId", "supplierId");

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "stock_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_quote_items" ADD CONSTRAINT "stock_quote_items_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "stock_quotes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_quote_offers" ADD CONSTRAINT "stock_quote_offers_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "stock_quotes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

