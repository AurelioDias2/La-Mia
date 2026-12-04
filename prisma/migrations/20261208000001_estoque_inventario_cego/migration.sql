-- AlterTable
ALTER TABLE "stock_count_lines" ADD COLUMN     "countedAt" TIMESTAMP(3),
ADD COLUMN     "countedById" TEXT,
ADD COLUMN     "firstQty" DECIMAL(18,4),
ADD COLUMN     "recountAsked" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "stock_counts" ADD COLUMN     "blind" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'GERAL';

