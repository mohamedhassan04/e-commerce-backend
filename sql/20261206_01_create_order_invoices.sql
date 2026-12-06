CREATE TABLE IF NOT EXISTS "tb_order_invoices" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
  "invoice_number" character varying(40) NOT NULL,
  "invoice_data" jsonb NOT NULL,
  "order_id" uuid NOT NULL,
  CONSTRAINT "PK_tb_order_invoices_id" PRIMARY KEY ("id"),
  CONSTRAINT "UQ_tb_order_invoices_invoice_number" UNIQUE ("invoice_number"),
  CONSTRAINT "FK_tb_order_invoices_order_id" FOREIGN KEY ("order_id")
    REFERENCES "tb_orders"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "IDX_tb_order_invoices_order_id"
  ON "tb_order_invoices" ("order_id");
