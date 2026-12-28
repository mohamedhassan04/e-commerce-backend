import { Node } from 'src/shared/node/common.entity';
import { Column, Entity, Index } from 'typeorm';
import { StockMovementType } from '../enums/stock.enums';

/** Append-only ledger of every stock change for a variant. */
@Entity('tb_stock_movements')
@Index('IDX_tb_stock_movements_variant_created', ['variantId', 'createdAt'])
@Index('IDX_tb_stock_movements_order_id', ['orderId'])
export class StockMovement extends Node {
  @Column({ name: 'variant_id', type: 'uuid' })
  variantId: string;

  @Column({ name: 'type', type: 'varchar', length: 32 })
  type: StockMovementType;

  /** Signed change: positive for incoming stock, negative for outgoing. */
  @Column({ name: 'quantity_delta', type: 'int' })
  quantityDelta: number;

  /** Variant stock after this movement was applied. */
  @Column({ name: 'stock_after', type: 'int' })
  stockAfter: number;

  @Column({ name: 'receipt_id', type: 'uuid', nullable: true })
  receiptId: string | null;

  @Column({ name: 'order_id', type: 'uuid', nullable: true })
  orderId: string | null;

  @Column({ name: 'order_number', type: 'varchar', length: 30, nullable: true })
  orderNumber: string | null;

  @Column({ name: 'note', type: 'varchar', length: 500, nullable: true })
  note: string | null;

  /** Auto-generated FIFO breakdown, e.g. "CARTON-001 ×10, CARTON-002 ×5". */
  @Column({ name: 'details', type: 'varchar', length: 1000, nullable: true })
  details: string | null;

  @Column({ name: 'created_by_id', type: 'uuid', nullable: true })
  createdById: string | null;
}
