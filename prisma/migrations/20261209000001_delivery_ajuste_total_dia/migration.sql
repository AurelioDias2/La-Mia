-- CreateTable
CREATE TABLE "motoboy_day_adjustments" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "motoboyId" TEXT NOT NULL,
    "deltaCents" INTEGER NOT NULL,
    "finalCents" INTEGER NOT NULL,
    "baseCents" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "motoboy_day_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "motoboy_day_adjustments_shiftId_motoboyId_key" ON "motoboy_day_adjustments"("shiftId", "motoboyId");

-- AddForeignKey
ALTER TABLE "motoboy_day_adjustments" ADD CONSTRAINT "motoboy_day_adjustments_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "delivery_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motoboy_day_adjustments" ADD CONSTRAINT "motoboy_day_adjustments_motoboyId_fkey" FOREIGN KEY ("motoboyId") REFERENCES "motoboys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

