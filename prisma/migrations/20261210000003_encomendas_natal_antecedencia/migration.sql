-- Encomendas aceitas com até 1 dia de antecedência (antes eram 3 dias).
ALTER TABLE "order_config" ALTER COLUMN "minLeadDays" SET DEFAULT 1;
UPDATE "order_config" SET "minLeadDays" = 1 WHERE "minLeadDays" = 3;

-- Datas bloqueadas por causa das encomendas de Natal: 20 a 24 de dezembro de 2026.
INSERT INTO "order_blocked_dates" ("id", "date", "reason", "createdById")
SELECT gen_random_uuid()::text, d::timestamp, 'devido às encomendas de Natal', 'sistema'
FROM generate_series('2026-12-20'::date, '2026-12-24'::date, interval '1 day') AS d
ON CONFLICT ("date") DO NOTHING;
