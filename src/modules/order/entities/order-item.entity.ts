import { Node } from 'src/shared/node/common.entity';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { ProductVariant } from 'src/modules/product/entities/product-variant.entity';
import { Order } from './order.entity';

@Entity('tb_order_items')
@Index('IDX_tb_order_items_order_id', ['order'])
@Index('IDX_tb_order_items_product_variant_id', ['productVariant'])
export class OrderItem extends Node {
  @Column({ name: 'quantity', type: 'int' })
  quantity: number;

  @Column({ name: 'price', type: 'decimal', precision: 10, scale: 2 })
  price: number;

  // Unit price before the product discount was applied (null when not discounted)
  @Column({
    name: 'original_price',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  originalPrice: number | null;

  @ManyToOne(() => ProductVariant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_variant_id' })
  productVariant: ProductVariant;

  @ManyToOne(() => Order, (order) => order.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;
}
