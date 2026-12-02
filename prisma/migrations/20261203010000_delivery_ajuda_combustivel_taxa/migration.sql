-- AlterTable
ALTER TABLE "delivery_change_requests" ADD COLUMN     "currentCents" INTEGER,
ADD COLUMN     "evidenceId" TEXT,
ADD COLUMN     "requestedCents" INTEGER;

-- AlterTable
ALTER TABLE "motoboy_closings" ADD COLUMN     "fuelAidCents" INTEGER NOT NULL DEFAULT 0;

