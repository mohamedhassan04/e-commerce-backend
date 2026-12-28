-- Stock tracking: receipts (lots), cartons, FIFO allocations and the stock ledger.
-- Tables: tb_stock_receipts, tb_stock_cartons, tb_stock_movements, tb_stock_allocations
-- Entities: src/modules/stock/entities/*.entity.ts
--           src/modules/stock/stock.service.ts
--
-- tb_product_variants.stock stays the single denormalized "total stock" column,
-- and always equals the sum of quantity_remaining across the variant's lots.
-- Existing stock is backfilled as one UNTRACED lot per variant at the end.

CREATE TABLE IF NOT EXISTS "tb_stock_receipts" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
  "variant_id" uuid NOT NULL,
  "kind" character varying(16) NOT NULL,
  "supplier_invoice_number" character varying(100) NULL,
  "invoice_date" date NULL,
  "received_at" TIMESTAMP NOT NULL DEFAULT now(),
  "quantity_initial" integer NOT NULL,
  "quantity_remaining" integer NOT NULL,
  "cartons_count" integer NULL,
  "quantity_per_carton" integer NULL,
  "note" character varying(500) NULL,
  "created_by_id" uuid NULL,
  CONSTRAINT "PK_tb_stock_receipts_id" PRIMARY KEY ("id"),
  CONSTRAINT "FK_tb_stock_receipts_variant_id" FOREIGN KEY ("variant_id")
    REFERENCES "tb_product_variants"("id") ON DELETE CASCADE,
  CONSTRAINT "CHK_tb_stock_receipts_quantities"
    CHECK ("quantity_initial" >= 0 AND "quantity_remaining" >= 0 AND "quantity_remaining" <= "quantity_initial")
);

-- FIFO lookup: open lots of a variant ordered by received date.
CREATE INDEX IF NOT EXISTS "IDX_tb_stock_receipts_variant_fifo"
  ON "tb_stock_receipts" ("variant_id", "received_at", "createdAt")
  WHERE "quantity_remaining" > 0;

CREATE INDEX IF NOT EXISTS "IDX_tb_stock_receipts_variant_id"
  ON "tb_stock_receipts" ("variant_id");

CREATE TABLE IF NOT EXISTS "tb_stock_cartons" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
  "receipt_id" uuid NOT NULL,
  "variant_id" uuid NOT NULL,
  "code" character varying(64) NOT NULL,
  "position" integer NOT NULL,
  "quantity_initial" integer NOT NULL,
  "quantity_remaining" integer NOT NULL,
  CONSTRAINT "PK_tb_stock_cartons_id" PRIMARY KEY ("id"),
  CONSTRAINT "FK_tb_stock_cartons_receipt_id" FOREIGN KEY ("receipt_id")
    REFERENCES "tb_stock_receipts"("id") ON DELETE CASCADE,
  CONSTRAINT "FK_tb_stock_cartons_variant_id" FOREIGN KEY ("variant_id")
    REFERENCES "tb_product_variants"("id") ON DELETE CASCADE,
  CONSTRAINT "CHK_tb_stock_cartons_quantities"
    CHECK ("quantity_initial" > 0 AND "quantity_remaining" >= 0 AND "quantity_remaining" <= "quantity_initial")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_tb_stock_cartons_receipt_code"
  ON "tb_stock_cartons" ("receipt_id", "code");

CREATE INDEX IF NOT EXISTS "IDX_tb_stock_cartons_variant_id"
  ON "tb_stock_cartons" ("variant_id");

CREATE TABLE IF NOT EXISTS "tb_stock_movements" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
  "variant_id" uuid NOT NULL,
  "type" character varying(32) NOT NULL,
  "quantity_delta" integer NOT NULL,
  "stock_after" integer NOT NULL,
  "receipt_id" uuid NULL,
  "order_id" uuid NULL,
  "order_number" character varying(30) NULL,
  "note" character varying(500) NULL,
  "details" character varying(1000) NULL,
  "created_by_id" uuid NULL,
  CONSTRAINT "PK_tb_stock_movements_id" PRIMARY KEY ("id"),
  CONSTRAINT "FK_tb_stock_movements_variant_id" FOREIGN KEY ("variant_id")
    REFERENCES "tb_product_variants"("id") ON DELETE CASCADE,
  CONSTRAINT "FK_tb_stock_movements_receipt_id" FOREIGN KEY ("receipt_id")
    REFERENCES "tb_stock_receipts"("id") ON DELETE SET NULL,
  CONSTRAINT "FK_tb_stock_movements_order_id" FOREIGN KEY ("order_id")
    REFERENCES "tb_orders"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "IDX_tb_stock_movements_variant_created"
  ON "tb_stock_movements" ("variant_id", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "IDX_tb_stock_movements_order_id"
  ON "tb_stock_movements" ("order_id");

-- Which lot/carton pieces an order item took. Cancelling the order restores
-- exactly these rows (returned_at is set) so FIFO layers stay accurate.
CREATE TABLE IF NOT EXISTS "tb_stock_allocations" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
  "variant_id" uuid NOT NULL,
  "receipt_id" uuid NOT NULL,
  "carton_id" uuid NULL,
  "order_id" uuid NULL,
  "order_item_id" uuid NULL,
  "quantity" integer NOT NULL,
  "returned_at" TIMESTAMPTZ NULL,
  CONSTRAINT "PK_tb_stock_allocations_id" PRIMARY KEY ("id"),
  CONSTRAINT "FK_tb_stock_allocations_variant_id" FOREIGN KEY ("variant_id")
    REFERENCES "tb_product_variants"("id") ON DELETE CASCADE,
  CONSTRAINT "FK_tb_stock_allocations_receipt_id" FOREIGN KEY ("receipt_id")
    REFERENCES "tb_stock_receipts"("id") ON DELETE CASCADE,
  CONSTRAINT "FK_tb_stock_allocations_carton_id" FOREIGN KEY ("carton_id")
    REFERENCES "tb_stock_cartons"("id") ON DELETE CASCADE,
  CONSTRAINT "FK_tb_stock_allocations_order_id" FOREIGN KEY ("order_id")
    REFERENCES "tb_orders"("id") ON DELETE SET NULL,
  CONSTRAINT "FK_tb_stock_allocations_order_item_id" FOREIGN KEY ("order_item_id")
    REFERENCES "tb_order_items"("id") ON DELETE SET NULL,
  CONSTRAINT "CHK_tb_stock_allocations_quantity" CHECK ("quantity" > 0)
);

CREATE INDEX IF NOT EXISTS "IDX_tb_stock_allocations_order_item_id"
  ON "tb_stock_allocations" ("order_item_id")
  WHERE "returned_at" IS NULL;

CREATE INDEX IF NOT EXISTS "IDX_tb_stock_allocations_receipt_id"
  ON "tb_stock_allocations" ("receipt_id");

-- Backfill: every piece currently in stock becomes one untraced lot.
-- received_at uses the variant's creation time so legacy stock is consumed
-- before newly received lots (FIFO, oldest first).
INSERT INTO "tb_stock_receipts"
  ("variant_id", "kind", "received_at", "quantity_initial", "quantity_remaining", "note")
SELECT
  v."id", 'UNTRACED', v."createdAt", v."stock", v."stock",
  'Initial stock at stock-tracking migration'
FROM "tb_product_variants" v
WHERE v."stock" > 0
  AND NOT EXISTS (
    SELECT 1 FROM "tb_stock_receipts" r WHERE r."variant_id" = v."id"
  );

-- Rollback:
-- DROP TABLE IF EXISTS "tb_stock_allocations";
-- DROP TABLE IF EXISTS "tb_stock_movements";
-- DROP TABLE IF EXISTS "tb_stock_cartons";
-- DROP TABLE IF EXISTS "tb_stock_receipts";
