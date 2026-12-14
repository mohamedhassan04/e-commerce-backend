-- Packeta shipping integration.
-- Tables: tb_orders (new columns), tb_product_variants, tb_order_shipments,
--         tb_shipment_events
-- Entities: src/modules/order/entities/order.entity.ts
--           src/modules/product/entities/product-variant.entity.ts
--           src/modules/shipping/entities/order-shipment.entity.ts
--           src/modules/shipping/entities/shipment-event.entity.ts

-- Order: persist the checkout shipping decision and the payment method.
-- "total" now includes "shipping_price"; existing rows stay valid because the
-- shipping price defaults to 0 and the method stays NULL.
ALTER TABLE "tb_orders"
  ADD COLUMN IF NOT EXISTS "shipping_method" character varying(32) NULL,
  ADD COLUMN IF NOT EXISTS "shipping_price" numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "payment_method" character varying(16) NOT NULL DEFAULT 'CARD';

-- Variant weight is entered by an admin and drives the Packeta weight filter
-- and the packet weight. 0 means "unknown" and the backend falls back to
-- PACKETA_DEFAULT_ITEM_WEIGHT_GRAMS.
ALTER TABLE "tb_product_variants"
  ADD COLUMN IF NOT EXISTS "weight_grams" integer NOT NULL DEFAULT 0;

-- Durable outbox: one row per order, created in the same transaction as the
-- order. The packet is only created after an admin confirms the order.
CREATE TABLE IF NOT EXISTS "tb_order_shipments" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
  "order_id" uuid NOT NULL,
  "provider" character varying(16) NOT NULL DEFAULT 'PACKETA',
  "method" character varying(32) NOT NULL,
  "status" character varying(24) NOT NULL DEFAULT 'AWAITING_CONFIRMATION',
  "packeta_packet_id" character varying(20) NULL,
  "packeta_barcode" character varying(24) NULL,
  "pickup_point_id" character varying(20) NULL,
  "pickup_point_name" character varying(255) NULL,
  "pickup_point_street" character varying(255) NULL,
  "pickup_point_city" character varying(100) NULL,
  "pickup_point_zip" character varying(20) NULL,
  "point_type" character varying(16) NULL,
  "carrier_id" character varying(32) NULL,
  "carrier_point_id" character varying(64) NULL,
  "weight_kg" numeric(6,3) NOT NULL,
  "cod_amount" numeric(10,2) NOT NULL DEFAULT 0,
  "declared_value" numeric(10,2) NOT NULL,
  "currency" character(3) NOT NULL DEFAULT 'CZK',
  "label_pdf" bytea NULL,
  "last_status_code" integer NULL,
  "last_status_text" character varying(255) NULL,
  "tracking_synced_at" TIMESTAMPTZ NULL,
  "attempts" integer NOT NULL DEFAULT 0,
  "next_retry_at" TIMESTAMPTZ NULL,
  "last_error_code" character varying(64) NULL,
  "last_error_message" text NULL,
  "request_payload" jsonb NULL,
  "response_payload" jsonb NULL,
  CONSTRAINT "PK_tb_order_shipments_id" PRIMARY KEY ("id"),
  CONSTRAINT "FK_tb_order_shipments_order_id" FOREIGN KEY ("order_id")
    REFERENCES "tb_orders"("id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_tb_order_shipments_order_id"
  ON "tb_order_shipments" ("order_id");

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_tb_order_shipments_packet_id"
  ON "tb_order_shipments" ("packeta_packet_id")
  WHERE "packeta_packet_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "IDX_tb_order_shipments_dispatch"
  ON "tb_order_shipments" ("status", "next_retry_at");

-- Append-only tracking history (unique per state change, deduplicated by the
-- worker with ON CONFLICT DO NOTHING).
CREATE TABLE IF NOT EXISTS "tb_shipment_events" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
  "shipment_id" uuid NOT NULL,
  "status_code" integer NOT NULL,
  "code_text" character varying(64) NOT NULL,
  "status_text" character varying(255) NOT NULL,
  "branch_id" integer NULL,
  "destination_branch_id" integer NULL,
  "external_tracking_code" character varying(64) NULL,
  "occurred_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "PK_tb_shipment_events_id" PRIMARY KEY ("id"),
  CONSTRAINT "FK_tb_shipment_events_shipment_id" FOREIGN KEY ("shipment_id")
    REFERENCES "tb_order_shipments"("id") ON DELETE CASCADE,
  CONSTRAINT "UQ_tb_shipment_events_state"
    UNIQUE ("shipment_id", "status_code", "occurred_at")
);

CREATE INDEX IF NOT EXISTS "IDX_tb_shipment_events_shipment"
  ON "tb_shipment_events" ("shipment_id");

-- Rollback:
-- DROP TABLE IF EXISTS "tb_shipment_events";
-- DROP TABLE IF EXISTS "tb_order_shipments";
-- ALTER TABLE "tb_product_variants" DROP COLUMN IF EXISTS "weight_grams";
-- ALTER TABLE "tb_orders"
--   DROP COLUMN IF EXISTS "payment_method",
--   DROP COLUMN IF EXISTS "shipping_price",
--   DROP COLUMN IF EXISTS "shipping_method";
