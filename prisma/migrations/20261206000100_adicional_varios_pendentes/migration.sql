-- Um pedido pendente por lançamento continua valendo, mas o adicional do motoboy (alvo = o motoboy) pode ter vários pedidos pendentes.
DROP INDEX "delivery_change_requests_pending_unique";
CREATE UNIQUE INDEX "delivery_change_requests_pending_unique" ON "delivery_change_requests"("targetType", "targetId") WHERE "status" = 'PENDENTE' AND "kind" <> 'ADICIONAL_MOTOBOY';
