-- AlterTable
ALTER TABLE "custom_orders" ADD COLUMN     "attendantName" TEXT;

-- AlterTable
ALTER TABLE "delivery_shifts" ADD COLUMN     "openedByName" TEXT;

-- CreateTable
CREATE TABLE "order_day_recipients" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_day_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_agenda_closures" (
    "id" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT NOT NULL,
    "closedByName" TEXT NOT NULL,
    "shiftId" TEXT,

    CONSTRAINT "order_agenda_closures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_agenda_sends" (
    "id" TEXT NOT NULL,
    "closureId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "sentById" TEXT NOT NULL,
    "sentByName" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "text" TEXT NOT NULL,

    CONSTRAINT "order_agenda_sends_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "order_agenda_closures_date_key" ON "order_agenda_closures"("date");

-- CreateIndex
CREATE UNIQUE INDEX "order_agenda_sends_closureId_recipientId_key" ON "order_agenda_sends"("closureId", "recipientId");

-- AddForeignKey
ALTER TABLE "order_agenda_sends" ADD CONSTRAINT "order_agenda_sends_closureId_fkey" FOREIGN KEY ("closureId") REFERENCES "order_agenda_closures"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_agenda_sends" ADD CONSTRAINT "order_agenda_sends_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "order_day_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

