-- CreateEnum
CREATE TYPE "DivergenciaStatus" AS ENUM ('NENHUMA', 'PENDENTE', 'APROVADA', 'MANTIDA', 'AJUSTADA');

-- AlterTable
ALTER TABLE "motoboy_closings" ADD COLUMN     "divergenceDecidedAt" TIMESTAMP(3),
ADD COLUMN     "divergenceDecidedById" TEXT,
ADD COLUMN     "divergenceDecisionNote" TEXT,
ADD COLUMN     "divergenceStatus" "DivergenciaStatus" NOT NULL DEFAULT 'NENHUMA';


-- Fechamentos que já tinham divergência passam a aguardar a decisão da Administração.
UPDATE "motoboy_closings" SET "divergenceStatus" = 'PENDENTE' WHERE "divergenceCents" <> 0 AND "status" = 'ATIVO';
