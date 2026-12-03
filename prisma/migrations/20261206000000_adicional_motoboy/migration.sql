-- AlterEnum
ALTER TYPE "ExtraFeeReason" ADD VALUE 'ENTREGA_DIVERGENTE';

-- AlterTable
ALTER TABLE "delivery_change_requests" ADD COLUMN     "extraReason" TEXT,
ADD COLUMN     "orderRef" TEXT;

