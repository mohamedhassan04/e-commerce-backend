import { Node } from 'src/shared/node/common.entity';
import { Column, Entity, Index } from 'typeorm';
import { StockReceiptKind } from '../enums/stock.enums';

/**
 * A stock lot received for a product variant.
 *
 * TRACED lots come from a supplier invoice and may be split into cartons.
 * UNTRACED lots are simple stock additions without an invoice (including the
 * stock that existed before stock tracking was introduced).
 *
 * `invoiceDate` is the supplier document date. FIFO consumption and the
 * "received" date always use `receivedAt`, the moment the admin created the
 * receive, then creation order.
 */
@Entity('tb_stock_receipts')
@Index('IDX_tb_stock_receipts_variant_fifo', [
  'variantId',
  'receivedAt',
  'createdAt',
])
export class StockReceipt extends Node {
  @Column({ name: 'variant_id', type: 'uuid' })
  variantId: string;

  @Column({
    name: 'kind',
    type: 'varchar',
    length: 16,
    default: StockReceiptKind.UNTRACED,
  })
  kind: StockReceiptKind;

  @Column({
    name: 'supplier_invoice_number',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  supplierInvoiceNumber: string | null;

  @Column({ name: 'invoice_date', type: 'date', nullable: true })
  invoiceDate: string | null;

  @Column({ name: 'received_at', type: 'timestamp' })
  receivedAt: Date;

  @Column({ name: 'quantity_initial', type: 'int' })
  quantityInitial: number;

  @Column({ name: 'quantity_remaining', type: 'int' })
  quantityRemaining: number;

  @Column({ name: 'cartons_count', type: 'int', nullable: true })
  cartonsCount: number | null;

  @Column({ name: 'quantity_per_carton', type: 'int', nullable: true })
  quantityPerCarton: number | null;

  @Column({ name: 'note', type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ name: 'created_by_id', type: 'uuid', nullable: true })
  createdById: string | null;
}
