-- Performance indexes for the order list/detail queries.
-- The order tables had no indexes on foreign keys or on the sort column used
-- by GET /order/all and GET /order/my-orders, so every page load scanned and
-- sorted the whole table and joined order items with a sequential scan.
--
-- Apply once on the production database:
--   docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" < sql/20261222_01_order_performance_indexes.sql

-- Admin order list: ORDER BY "createdAt" DESC, optional status filter.
CREATE INDEX IF NOT EXISTS "IDX_tb_orders_created_at"
  ON "tb_orders" ("createdAt" DESC);

CREATE INDEX IF NOT EXISTS "IDX_tb_orders_status_created_at"
  ON "tb_orders" ("status", "createdAt" DESC);

-- Customer order list: filter by user_id, ORDER BY "createdAt" DESC.
CREATE INDEX IF NOT EXISTS "IDX_tb_orders_user_id_created_at"
  ON "tb_orders" ("user_id", "createdAt" DESC);

-- Joins from orders/details to their items and from items to product variants.
CREATE INDEX IF NOT EXISTS "IDX_tb_order_items_order_id"
  ON "tb_order_items" ("order_id");

CREATE INDEX IF NOT EXISTS "IDX_tb_order_items_product_variant_id"
  ON "tb_order_items" ("product_variant_id");

CREATE INDEX IF NOT EXISTS "IDX_tb_product_variants_product_id"
  ON "tb_product_variants" ("product_id");
