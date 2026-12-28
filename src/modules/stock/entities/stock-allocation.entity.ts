import { Node } from 'src/shared/node/common.entity';
import { Column, Entity, Index } from 'typeorm';

/**
 * Records how much of an order item was taken from which lot/carton.
 * Cancelling the order returns those exact pieces to the same lots/cartons.
 */
@Entity('tb_stock_allocations')
@Index('IDX_tb_stock_allocations_order_item_id', ['orderItemId'])
@Index('IDX_tb_stock_allocations_receipt_id', ['receiptId'])
export class StockAllocation extends Node {
  @Column({ name: 'variant_id', type: 'uuid' })
  variantId: string;

  @Column({ name: 'receipt_id', type: 'uuid' })
  receiptId: string;

  @Column({ name: 'carton_id', type: 'uuid', nullable: true })
  cartonId: string | null;

  @Column({ name: 'order_id', type: 'uuid', nullable: true })
  orderId: string | null;

  @Column({ name: 'order_item_id', type: 'uuid', nullable: true })
  orderItemId: string | null;

  @Column({ name: 'quantity', type: 'int' })
  quantity: number;

  @Column({ name: 'returned_at', type: 'timestamptz', nullable: true })
  returnedAt: Date | null;
}
