-- CreateEnum
CREATE TYPE "IncidentOrigin" AS ENUM ('IFOOD', 'SITE_PROPRIO', 'MANUAL');

-- CreateEnum
CREATE TYPE "IncidentErrorType" AS ENUM ('SABOR_INCORRETO', 'PRODUTO_ESQUECIDO', 'QUANTIDADE_INCORRETA', 'PEDIDO_TROCADO', 'PEDIDO_INCOMPLETO', 'PRODUTO_DANIFICADO', 'PROBLEMA_QUALIDADE', 'ERRO_ATENDIMENTO', 'ERRO_SEPARACAO', 'ERRO_EXPEDICAO', 'ERRO_ENTREGA', 'ENDERECO_INCORRETO', 'OUTROS');

-- CreateEnum
CREATE TYPE "ProductDestination" AS ENUM ('FICOU_COM_CLIENTE', 'RETORNOU_LOJA', 'DESCARTADO', 'NAO_ENVIADO_ORIGINALMENTE', 'OUTRO');

-- CreateEnum
CREATE TYPE "ResponsibilityStatus" AS ENUM ('EM_APURACAO', 'CONFIRMADA', 'DESCARTADA');

-- CreateEnum
CREATE TYPE "ReturnReason" AS ENUM ('BUSCAR_PEDIDO_ERRADO', 'RETORNAR_AO_CLIENTE', 'DEVOLVER_A_LOJA', 'CLIENTE_NAO_LOCALIZADO', 'ENDERECO_INCORRETO', 'RECOLHER_PRODUTOS', 'OUTRO');

-- CreateEnum
CREATE TYPE "ExtraFeeReason" AS ENUM ('DESLOCAMENTO_ADICIONAL', 'MUDANCA_ENDERECO', 'ESPERA_ADICIONAL', 'RETORNO_SOLICITADO', 'DISTANCIA_MAIOR', 'OUTRA');

-- CreateTable
CREATE TABLE "wrong_order_incidents" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "origin" "IncidentOrigin" NOT NULL,
    "originalOrderNumber" TEXT,
    "originalOrderId" TEXT,
    "customerName" TEXT,
    "motoboyId" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "errorType" "IncidentErrorType" NOT NULL,
    "description" TEXT NOT NULL,
    "sector" TEXT,
    "involvedName" TEXT,
    "responsibility" "ResponsibilityStatus" NOT NULL DEFAULT 'EM_APURACAO',
    "evidenceId" TEXT NOT NULL,
    "comandaDeliveryFeeCents" INTEGER,
    "reentregaFeeCents" INTEGER NOT NULL,
    "returnFeeCents" INTEGER NOT NULL DEFAULT 0,
    "returnMotoboyId" TEXT,
    "otherExpenseCents" INTEGER NOT NULL DEFAULT 0,
    "otherExpenseNote" TEXT,
    "productsCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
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

    CONSTRAINT "wrong_order_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wrong_order_products" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "qtyAffected" INTEGER NOT NULL,
    "qtyResent" INTEGER NOT NULL DEFAULT 0,
    "qtyReturned" INTEGER NOT NULL DEFAULT 0,
    "qtyLost" INTEGER NOT NULL DEFAULT 0,
    "unitPriceCents" INTEGER,
    "totalCents" INTEGER,
    "priceSource" TEXT NOT NULL,
    "comandaQty" INTEGER,
    "destination" "ProductDestination",

    CONSTRAINT "wrong_order_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "motoboy_returns" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "motoboyId" TEXT NOT NULL,
    "orderNumber" TEXT,
    "origin" "IncidentOrigin",
    "neighborhoodRaw" TEXT,
    "reason" "ReturnReason" NOT NULL,
    "description" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "involvedName" TEXT,
    "incidentId" TEXT,
    "evidenceId" TEXT NOT NULL,
    "status" "DeliveryOrderStatus" NOT NULL DEFAULT 'ATIVO',
    "cancelReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "motoboy_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extra_fees" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "motoboyId" TEXT NOT NULL,
    "orderRef" TEXT,
    "reason" "ExtraFeeReason" NOT NULL,
    "description" TEXT NOT NULL,
    "requestedCents" INTEGER NOT NULL,
    "registeredCents" INTEGER NOT NULL,
    "evidenceId" TEXT NOT NULL,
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

    CONSTRAINT "extra_fees_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wrong_order_incidents_evidenceId_key" ON "wrong_order_incidents"("evidenceId");

-- CreateIndex
CREATE INDEX "wrong_order_incidents_shiftId_motoboyId_idx" ON "wrong_order_incidents"("shiftId", "motoboyId");

-- CreateIndex
CREATE INDEX "wrong_order_incidents_reviewStatus_idx" ON "wrong_order_incidents"("reviewStatus");

-- CreateIndex
CREATE UNIQUE INDEX "motoboy_returns_evidenceId_key" ON "motoboy_returns"("evidenceId");

-- CreateIndex
CREATE INDEX "motoboy_returns_shiftId_motoboyId_idx" ON "motoboy_returns"("shiftId", "motoboyId");

-- CreateIndex
CREATE UNIQUE INDEX "extra_fees_evidenceId_key" ON "extra_fees"("evidenceId");

-- CreateIndex
CREATE INDEX "extra_fees_shiftId_motoboyId_idx" ON "extra_fees"("shiftId", "motoboyId");

-- AddForeignKey
ALTER TABLE "wrong_order_incidents" ADD CONSTRAINT "wrong_order_incidents_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrong_order_incidents" ADD CONSTRAINT "wrong_order_incidents_motoboyId_fkey" FOREIGN KEY ("motoboyId") REFERENCES "motoboys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrong_order_incidents" ADD CONSTRAINT "wrong_order_incidents_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "delivery_routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrong_order_incidents" ADD CONSTRAINT "wrong_order_incidents_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrong_order_products" ADD CONSTRAINT "wrong_order_products_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "wrong_order_incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_returns" ADD CONSTRAINT "motoboy_returns_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_returns" ADD CONSTRAINT "motoboy_returns_motoboyId_fkey" FOREIGN KEY ("motoboyId") REFERENCES "motoboys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_returns" ADD CONSTRAINT "motoboy_returns_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "wrong_order_incidents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_returns" ADD CONSTRAINT "motoboy_returns_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extra_fees" ADD CONSTRAINT "extra_fees_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extra_fees" ADD CONSTRAINT "extra_fees_motoboyId_fkey" FOREIGN KEY ("motoboyId") REFERENCES "motoboys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extra_fees" ADD CONSTRAINT "extra_fees_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

