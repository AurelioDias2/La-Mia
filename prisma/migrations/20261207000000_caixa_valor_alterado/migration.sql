-- AlterTable
ALTER TABLE "cash_closings" ADD COLUMN     "countedChangeReason" TEXT,
ADD COLUMN     "countedChangedAt" TIMESTAMP(3),
ADD COLUMN     "countedChangedById" TEXT,
ADD COLUMN     "originalCountedCents" INTEGER;

-- AlterTable
ALTER TABLE "cash_movements" ADD COLUMN     "amountChangeReason" TEXT,
ADD COLUMN     "amountChangedAt" TIMESTAMP(3),
ADD COLUMN     "amountChangedById" TEXT,
ADD COLUMN     "originalAmountCents" INTEGER;

-- AlterTable
ALTER TABLE "delivery_shifts" ADD COLUMN     "openingChangeReason" TEXT,
ADD COLUMN     "openingChangedAt" TIMESTAMP(3),
ADD COLUMN     "openingChangedById" TEXT,
ADD COLUMN     "originalOpeningCashCents" INTEGER;

