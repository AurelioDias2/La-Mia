-- Destino da saída (para onde foi o produto) + lista de destinos cadastráveis
ALTER TABLE "stock_movements" ADD COLUMN "destination" TEXT;

CREATE TABLE "stock_destinations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stock_destinations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "stock_destinations_name_key" ON "stock_destinations"("name");

INSERT INTO "stock_destinations" ("id","name") VALUES
  ('dest_frente','Frente da loja'),
  ('dest_cozinha','Cozinha'),
  ('dest_confeitaria','Confeitaria'),
  ('dest_delivery','Delivery'),
  ('dest_eventos','Eventos e encomendas');
