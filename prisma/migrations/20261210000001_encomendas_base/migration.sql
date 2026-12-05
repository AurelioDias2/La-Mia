-- CreateEnum
CREATE TYPE "OrderProductKind" AS ENUM ('COOKAO', 'MINI', 'COOKIE65');

-- CreateEnum
CREATE TYPE "OrderComponentRole" AS ENUM ('MASSA', 'RECHEIO');

-- CreateEnum
CREATE TYPE "OrderCategory" AS ENUM ('TRADICIONAL', 'ESPECIAL');

-- CreateEnum
CREATE TYPE "OrderServiceStatus" AS ENUM ('RASCUNHO', 'AGUARDANDO_PAGAMENTO', 'AGUARDANDO_AUTORIZACAO', 'CONFIRMADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "OrderProductionStatus" AS ENUM ('AGUARDANDO', 'EM_PRODUCAO', 'PRONTA');

-- CreateEnum
CREATE TYPE "OrderFulfillmentStatus" AS ENUM ('AGUARDANDO_RETIRADA', 'RETIRADA', 'AGUARDANDO_ENTREGA_AUTORIZADA', 'EM_ENTREGA', 'ENTREGUE');

-- CreateEnum
CREATE TYPE "OrderModality" AS ENUM ('RETIRADA', 'ENTREGA');

-- CreateEnum
CREATE TYPE "OrderPaymentMethod" AS ENUM ('PIX', 'CARTAO', 'DINHEIRO');

-- CreateEnum
CREATE TYPE "OrderPaymentState" AS ENUM ('RECEBIDO', 'ANALISADO', 'DIVERGENTE', 'AGUARDANDO_BANCO', 'CONFIRMADO', 'REJEITADO');

-- CreateEnum
CREATE TYPE "OrderAuthRule" AS ENUM ('DOMINGO', 'HORARIO', 'DATA_BLOQUEADA', 'ANTECEDENCIA', 'PRECO', 'ENTREGA', 'SALDO_RETIRADA', 'ESTORNO', 'OUTRA');

-- CreateEnum
CREATE TYPE "OrderAuthStatus" AS ENUM ('PENDENTE', 'APROVADA', 'REJEITADA');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "ordersAccess" "ModuleAccessLevel";

-- CreateTable
CREATE TABLE "order_config" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "depositPercent" INTEGER NOT NULL DEFAULT 50,
    "fruitAddonCents" INTEGER NOT NULL DEFAULT 4000,
    "minLeadDays" INTEGER NOT NULL DEFAULT 3,
    "maxLeadDays" INTEGER NOT NULL DEFAULT 180,
    "slotStepMin" INTEGER NOT NULL DEFAULT 30,
    "preBookingHours" INTEGER NOT NULL DEFAULT 48,

    CONSTRAINT "order_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_weekday_hours" (
    "weekday" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "openMin" INTEGER NOT NULL DEFAULT 720,
    "closeMin" INTEGER NOT NULL DEFAULT 1170,

    CONSTRAINT "order_weekday_hours_pkey" PRIMARY KEY ("weekday")
);

-- CreateTable
CREATE TABLE "order_blocked_dates" (
    "id" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_blocked_dates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_products" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "OrderProductKind" NOT NULL,
    "description" TEXT,
    "minUnits" INTEGER,
    "minPerFlavor" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_components" (
    "id" TEXT NOT NULL,
    "role" "OrderComponentRole" NOT NULL,
    "name" TEXT NOT NULL,
    "category" "OrderCategory" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "order_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_combos" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "massaId" TEXT NOT NULL,
    "recheioId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "order_combos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_cookao_prices" (
    "id" TEXT NOT NULL,
    "category" "OrderCategory" NOT NULL,
    "sizeCm" INTEGER NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "weightLabel" TEXT NOT NULL,
    "slicesLabel" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "order_cookao_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_unit_flavors" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "order_unit_flavors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_orders" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "customerName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "pickupDate" TIMESTAMP(3) NOT NULL,
    "pickupMin" INTEGER NOT NULL,
    "modality" "OrderModality" NOT NULL DEFAULT 'RETIRADA',
    "serviceStatus" "OrderServiceStatus" NOT NULL DEFAULT 'AGUARDANDO_PAGAMENTO',
    "productionStatus" "OrderProductionStatus" NOT NULL DEFAULT 'AGUARDANDO',
    "fulfillmentStatus" "OrderFulfillmentStatus" NOT NULL DEFAULT 'AGUARDANDO_RETIRADA',
    "totalCents" INTEGER NOT NULL,
    "calculatedCents" INTEGER NOT NULL,
    "informedTotalCents" INTEGER,
    "depositPercent" INTEGER NOT NULL DEFAULT 50,
    "shippingCents" INTEGER NOT NULL DEFAULT 0,
    "keyword" TEXT,
    "notes" TEXT,
    "originalForm" TEXT,
    "aiExtraction" JSONB,
    "aiStatus" TEXT,
    "attendantId" TEXT,
    "attendantNote" TEXT,
    "createdById" TEXT NOT NULL,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "finalizedById" TEXT,
    "finalizedAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "pickedUpBy" TEXT,
    "pickedUpAt" TIMESTAMP(3),
    "deliveryInfo" JSONB,
    "historical" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "custom_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_order_items" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" "OrderProductKind" NOT NULL,
    "productName" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sizeCm" INTEGER,
    "category" "OrderCategory",
    "massa" TEXT,
    "recheio" TEXT,
    "flavor" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "fruits" BOOLEAN NOT NULL DEFAULT false,
    "addonCents" INTEGER NOT NULL DEFAULT 0,
    "totalCents" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "custom_order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_attachments" (
    "id" TEXT NOT NULL,
    "orderId" TEXT,
    "kind" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_payments" (
    "id" TEXT NOT NULL,
    "orderId" TEXT,
    "method" "OrderPaymentMethod" NOT NULL DEFAULT 'PIX',
    "isRefund" BOOLEAN NOT NULL DEFAULT false,
    "state" "OrderPaymentState" NOT NULL DEFAULT 'RECEBIDO',
    "amountCents" INTEGER NOT NULL,
    "confirmedCents" INTEGER,
    "attachmentId" TEXT,
    "senderPhone" TEXT,
    "payerName" TEXT,
    "beneficiary" TEXT,
    "bank" TEXT,
    "pixKey" TEXT,
    "transactionId" TEXT,
    "paidAt" TIMESTAMP(3),
    "scheduled" BOOLEAN NOT NULL DEFAULT false,
    "aiRead" JSONB,
    "note" TEXT,
    "receivedById" TEXT NOT NULL,
    "analyzedById" TEXT,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "rejectedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_events" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "userId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "note" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_authorizations" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "rule" "OrderAuthRule" NOT NULL,
    "justification" TEXT NOT NULL,
    "valueCents" INTEGER,
    "requestedById" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "OrderAuthStatus" NOT NULL DEFAULT 'PENDENTE',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,

    CONSTRAINT "order_authorizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_contacts" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "note" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_schedules" (
    "id" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL,
    "textHash" TEXT NOT NULL,
    "orderCount" INTEGER NOT NULL,
    "generatedById" TEXT NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "order_blocked_dates_date_key" ON "order_blocked_dates"("date");

-- CreateIndex
CREATE UNIQUE INDEX "order_products_slug_key" ON "order_products"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "order_components_role_name_key" ON "order_components"("role", "name");

-- CreateIndex
CREATE UNIQUE INDEX "order_combos_name_key" ON "order_combos"("name");

-- CreateIndex
CREATE UNIQUE INDEX "order_cookao_prices_category_sizeCm_key" ON "order_cookao_prices"("category", "sizeCm");

-- CreateIndex
CREATE UNIQUE INDEX "order_unit_flavors_productId_name_key" ON "order_unit_flavors"("productId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "custom_orders_number_key" ON "custom_orders"("number");

-- CreateIndex
CREATE UNIQUE INDEX "custom_orders_keyword_key" ON "custom_orders"("keyword");

-- CreateIndex
CREATE INDEX "custom_orders_pickupDate_pickupMin_idx" ON "custom_orders"("pickupDate", "pickupMin");

-- CreateIndex
CREATE INDEX "custom_orders_phone_idx" ON "custom_orders"("phone");

-- CreateIndex
CREATE INDEX "custom_orders_serviceStatus_idx" ON "custom_orders"("serviceStatus");

-- CreateIndex
CREATE INDEX "custom_order_items_orderId_idx" ON "custom_order_items"("orderId");

-- CreateIndex
CREATE INDEX "order_attachments_sha256_idx" ON "order_attachments"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "order_payments_attachmentId_key" ON "order_payments"("attachmentId");

-- CreateIndex
CREATE INDEX "order_payments_orderId_idx" ON "order_payments"("orderId");

-- CreateIndex
CREATE INDEX "order_payments_state_idx" ON "order_payments"("state");

-- CreateIndex
CREATE INDEX "order_payments_transactionId_idx" ON "order_payments"("transactionId");

-- CreateIndex
CREATE INDEX "order_events_orderId_at_idx" ON "order_events"("orderId", "at");

-- CreateIndex
CREATE INDEX "order_authorizations_orderId_status_idx" ON "order_authorizations"("orderId", "status");

-- CreateIndex
CREATE INDEX "order_contacts_orderId_at_idx" ON "order_contacts"("orderId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "order_schedules_date_version_key" ON "order_schedules"("date", "version");

-- AddForeignKey
ALTER TABLE "order_combos" ADD CONSTRAINT "order_combos_massaId_fkey" FOREIGN KEY ("massaId") REFERENCES "order_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_combos" ADD CONSTRAINT "order_combos_recheioId_fkey" FOREIGN KEY ("recheioId") REFERENCES "order_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_unit_flavors" ADD CONSTRAINT "order_unit_flavors_productId_fkey" FOREIGN KEY ("productId") REFERENCES "order_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_order_items" ADD CONSTRAINT "custom_order_items_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "custom_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_attachments" ADD CONSTRAINT "order_attachments_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "custom_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_payments" ADD CONSTRAINT "order_payments_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "custom_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_payments" ADD CONSTRAINT "order_payments_attachmentId_fkey" FOREIGN KEY ("attachmentId") REFERENCES "order_attachments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "custom_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_authorizations" ADD CONSTRAINT "order_authorizations_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "custom_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_contacts" ADD CONSTRAINT "order_contacts_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "custom_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Quem já opera o Delivery continua operando junto (mesma equipe); a Administração pode tirar o acesso depois.
UPDATE "users" SET "ordersAccess" = "deliveryAccess" WHERE "deliveryAccess" IS NOT NULL;
