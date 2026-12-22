import { Node } from 'src/shared/node/common.entity';
import { OrderStatus } from 'src/shared/enum/enum.type';
import { Users } from 'src/modules/users/entities/user.entity';
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
} from 'typeorm';
import { OrderItem } from './order-item.entity';
import { OrderShippingAddress } from './order-shipping-address.entity';
import { OrderInvoice } from './order-invoice.entity';
import {
  PaymentMethod,
  ShippingMethod,
} from 'src/modules/shipping/enums/shipping.enums';
import { OrderShipment } from 'src/modules/shipping/entities/order-shipment.entity';

@Entity('tb_orders')
@Index(['orderNumber'], { unique: true })
@Index('UQ_tb_orders_guest_tracking_token_hash', ['guestTrackingTokenHash'], {
  unique: true,
  where: 'guest_tracking_token_hash IS NOT NULL',
})
@Index('IDX_tb_orders_created_at', ['createdAt'])
@Index('IDX_tb_orders_status_created_at', ['status', 'createdAt'])
@Index('IDX_tb_orders_user_id_created_at', ['user', 'createdAt'])
export class Order extends Node {
  @Column({ name: 'order_number', type: 'varchar', length: 30, unique: true })
  orderNumber: string;

  @Column({
    name: 'status',
    type: 'enum',
    enum: OrderStatus,
    default: OrderStatus.PENDING,
  })
  status: OrderStatus;

  @Column({ name: 'delivered_at', type: 'timestamp', nullable: true })
  deliveredAt: Date | null;

  @Column({ name: 'email_language', type: 'varchar', length: 2, default: 'en' })
  emailLanguage: 'cz' | 'en';

  @Column({ name: 'total', type: 'decimal', precision: 10, scale: 2 })
  total: number;

  @Column({ name: 'shipping_method', type: 'varchar', length: 32, nullable: true })
  shippingMethod: ShippingMethod | null;

  @Column({
    name: 'shipping_price',
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
  })
  shippingPrice: number;

  @Column({
    name: 'payment_method',
    type: 'varchar',
    length: 16,
    default: PaymentMethod.CARD,
  })
  paymentMethod: PaymentMethod;

  @Column({ name: 'guest_email', type: 'varchar', length: 255, nullable: true })
  guestEmail: string | null;

  @Column({
    name: 'guest_first_name',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  guestFirstName: string | null;

  @Column({
    name: 'guest_last_name',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  guestLastName: string | null;

  @Column({ name: 'guest_tracking_token_hash', type: 'varchar', length: 64, nullable: true })
  guestTrackingTokenHash: string | null;

  @Column({ name: 'guest_tracking_expires_at', type: 'timestamptz', nullable: true })
  guestTrackingExpiresAt: Date | null;

  @Column({ name: 'guest_tracking_revoked_at', type: 'timestamptz', nullable: true })
  guestTrackingRevokedAt: Date | null;

  @OneToOne(
    () => OrderShippingAddress,
    (shippingAddress) => shippingAddress.order,
    { cascade: true },
  )
  shippingAddress: OrderShippingAddress;

  @ManyToOne(() => Users, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user: Users | null;

  @OneToMany(() => OrderItem, (item) => item.order, { cascade: true })
  items: OrderItem[];

  @OneToMany(() => OrderInvoice, (invoice) => invoice.order)
  invoices: OrderInvoice[];

  @OneToOne(() => OrderShipment, (shipment) => shipment.order)
  shipment: OrderShipment | null;
}
