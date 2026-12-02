-- Fechamentos feitos ANTES da ajuda de combustível existir ficaram sem os R$ 20,00 do dia.
-- Acerta cada fechamento ativo que teve movimento no dia: soma a ajuda ao total calculado E ao valor informado,
-- então a diferença (divergência) que já existia continua exatamente a mesma (nada é apagado nem criado), e deixa uma nota.
UPDATE "motoboy_closings" c
SET "fuelAidCents" = 2000,
    "calculatedCents" = c."calculatedCents" + 2000,
    "reportedCents" = c."reportedCents" + 2000,
    "notes" = CASE WHEN c."notes" IS NULL OR c."notes" = '' THEN 'Ajuda de combustível de R$ 20,00 acrescentada depois do fechamento (ajuste automático).' ELSE c."notes" || ' | Ajuda de combustível de R$ 20,00 acrescentada depois do fechamento (ajuste automático).' END
WHERE c."status" = 'ATIVO'
  AND c."fuelAidCents" = 0
  AND (
    EXISTS (SELECT 1 FROM "delivery_orders" o WHERE o."shiftId" = c."shiftId" AND o."motoboyId" = c."motoboyId" AND o."status" = 'ATIVO')
    OR EXISTS (SELECT 1 FROM "wrong_order_incidents" i WHERE i."shiftId" = c."shiftId" AND i."status" = 'ATIVO' AND (i."motoboyId" = c."motoboyId" OR i."returnMotoboyId" = c."motoboyId"))
    OR EXISTS (SELECT 1 FROM "motoboy_returns" r WHERE r."shiftId" = c."shiftId" AND r."motoboyId" = c."motoboyId" AND r."status" = 'ATIVO')
    OR EXISTS (SELECT 1 FROM "extra_fees" e WHERE e."shiftId" = c."shiftId" AND e."motoboyId" = c."motoboyId" AND e."status" = 'ATIVO')
    OR c."siteCount" > 0
  );
