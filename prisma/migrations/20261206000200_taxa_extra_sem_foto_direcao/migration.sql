-- DropForeignKey
ALTER TABLE "extra_fees" DROP CONSTRAINT "extra_fees_evidenceId_fkey";

-- AlterTable
ALTER TABLE "extra_fees" ALTER COLUMN "evidenceId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "extra_fees" ADD CONSTRAINT "extra_fees_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "evidences"("id") ON DELETE SET NULL ON UPDATE CASCADE;

