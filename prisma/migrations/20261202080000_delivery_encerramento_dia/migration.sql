-- AlterTable
ALTER TABLE "delivery_shifts" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closedById" TEXT,
ADD COLUMN     "closingNote" TEXT,
ADD COLUMN     "closingPendencies" TEXT[] DEFAULT ARRAY[]::TEXT[];

