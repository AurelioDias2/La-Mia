-- CreateTable
CREATE TABLE "stock_requests" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "targetId" TEXT,
    "targetLabel" TEXT,
    "payload" JSONB,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "requestedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "result" TEXT,

    CONSTRAINT "stock_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_requests_number_key" ON "stock_requests"("number");

-- CreateIndex
CREATE INDEX "stock_requests_status_createdAt_idx" ON "stock_requests"("status", "createdAt");

-- CreateIndex
CREATE INDEX "stock_requests_requestedById_createdAt_idx" ON "stock_requests"("requestedById", "createdAt");
