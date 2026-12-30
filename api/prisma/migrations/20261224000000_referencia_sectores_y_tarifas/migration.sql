-- Referencia opcional para llegar a la instalación.
ALTER TABLE "facilities" ADD COLUMN "reference" TEXT;

-- Un mismo nombre de sector puede existir en dos ciudades.
ALTER TABLE "sectors" DROP CONSTRAINT "sectors_pkey";
ALTER TABLE "sectors" ADD CONSTRAINT "sectors_pkey" PRIMARY KEY ("city", "name");

-- Tarifas estándar (día o noche, entre semana o fin de semana), separadas de las especiales.
ALTER TABLE "price_rules" ADD COLUMN "standard" BOOLEAN NOT NULL DEFAULT false;
UPDATE "price_rules" SET "standard" = true, "sort" = 1000
WHERE "name" = 'Noche' AND "startMin" = 1080 AND "endMin" = 1440 AND cardinality("weekdays") = 7;

-- El anticipo mínimo pasa a ser 10 %.
UPDATE "organizations" SET "depositPercent" = 10 WHERE "depositPercent" < 10;
