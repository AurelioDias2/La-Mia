-- AlterTable
ALTER TABLE "wrong_order_incidents" ADD COLUMN     "adminSeenAt" TIMESTAMP(3),
ADD COLUMN     "quickEntry" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "readAt" TIMESTAMP(3),
ADD COLUMN     "readFeeCents" INTEGER,
ADD COLUMN     "readStatus" TEXT;

