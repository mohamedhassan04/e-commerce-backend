import { Node } from 'src/shared/node/common.entity';
import { Column, Entity, Index } from 'typeorm';

@Entity('tb_stock_cartons')
@Index('UQ_tb_stock_cartons_receipt_code', ['receiptId', 'code'], {
  unique: true,
})
@Index('IDX_tb_stock_cartons_variant_id', ['variantId'])
export class StockCarton extends Node {
  @Column({ name: 'receipt_id', type: 'uuid' })
  receiptId: string;

  @Column({ name: 'variant_id', type: 'uuid' })
  variantId: string;

  /** Human readable code, e.g. CARTON-001, unique per receipt. */
  @Column({ name: 'code', type: 'varchar', length: 64 })
  code: string;

  /** 1-based position inside the receipt; cartons are consumed in this order. */
  @Column({ name: 'position', type: 'int' })
  position: number;

  @Column({ name: 'quantity_initial', type: 'int' })
  quantityInitial: number;

  @Column({ name: 'quantity_remaining', type: 'int' })
  quantityRemaining: number;
}
