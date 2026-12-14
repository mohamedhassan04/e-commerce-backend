import { Node } from 'src/shared/node/common.entity';
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  OneToMany,
  OneToOne,
} from 'typeorm';
import { Order } from 'src/modules/order/entities/order.entity';
import {
  ShipmentProvider,
  ShipmentStatus,
  ShippingMethod,
} from '../enums/shipping.enums';
import { ShipmentEvent } from './shipment-event.entity';

/**
 * Durable outbox + provider state for a Packeta packet.
 *
 * The row is created atomically with the order. It is only dispatched after an
 * admin confirms the order, so an unpaid/cancellable order never costs a parcel.
 */
@Entity('tb_order_shipments')
@Index('UQ_tb_order_shipments_order_id', ['order'], { unique: true })
@Index('UQ_tb_order_shipments_packet_id', ['packetaPacketId'], {
  unique: true,
  where: 'packeta_packet_id IS NOT NULL',
})
@Index('IDX_tb_order_shipments_dispatch', ['status', 'nextRetryAt'])
export class OrderShipment extends Node {
  @OneToOne(() => Order, (order) => order.shipment, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({
    name: 'provider',
    type: 'varchar',
    length: 16,
    default: ShipmentProvider.PACKETA,
  })
  provider: ShipmentProvider;

  @Column({ name: 'method', type: 'varchar', length: 32 })
  method: ShippingMethod;

  @Column({
    name: 'status',
    type: 'varchar',
    length: 24,
    default: ShipmentStatus.AWAITING_CONFIRMATION,
  })
  status: ShipmentStatus;

  @Column({
    name: 'packeta_packet_id',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  packetaPacketId: string | null;

  @Column({
    name: 'packeta_barcode',
    type: 'varchar',
    length: 24,
    nullable: true,
  })
  packetaBarcode: string | null;

  @Column({ name: 'pickup_point_id', type: 'varchar', length: 20, nullable: true })
  pickupPointId: string | null;

  @Column({
    name: 'pickup_point_name',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  pickupPointName: string | null;

  @Column({
    name: 'pickup_point_street',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  pickupPointStreet: string | null;

  @Column({
    name: 'pickup_point_city',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  pickupPointCity: string | null;

  @Column({ name: 'pickup_point_zip', type: 'varchar', length: 20, nullable: true })
  pickupPointZip: string | null;

  @Column({ name: 'point_type', type: 'varchar', length: 16, nullable: true })
  pointType: string | null;

  @Column({ name: 'carrier_id', type: 'varchar', length: 32, nullable: true })
  carrierId: string | null;

  @Column({
    name: 'carrier_point_id',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  carrierPointId: string | null;

  @Column({ name: 'weight_kg', type: 'numeric', precision: 6, scale: 3 })
  weightKg: number;

  @Column({
    name: 'cod_amount',
    type: 'numeric',
    precision: 10,
    scale: 2,
    default: 0,
  })
  codAmount: number;

  @Column({ name: 'declared_value', type: 'numeric', precision: 10, scale: 2 })
  declaredValue: number;

  @Column({ name: 'currency', type: 'char', length: 3, default: 'CZK' })
  currency: string;

  /** Private label PDF. Never stored under the public /uploads mount. */
  @Column({ name: 'label_pdf', type: 'bytea', nullable: true, select: false })
  labelPdf: Buffer | null;

  @Column({ name: 'last_status_code', type: 'int', nullable: true })
  lastStatusCode: number | null;

  @Column({
    name: 'last_status_text',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  lastStatusText: string | null;

  @Column({ name: 'tracking_synced_at', type: 'timestamptz', nullable: true })
  trackingSyncedAt: Date | null;

  @Column({ name: 'attempts', type: 'int', default: 0 })
  attempts: number;

  @Column({ name: 'next_retry_at', type: 'timestamptz', nullable: true })
  nextRetryAt: Date | null;

  @Column({ name: 'last_error_code', type: 'varchar', length: 64, nullable: true })
  lastErrorCode: string | null;

  @Column({ name: 'last_error_message', type: 'text', nullable: true })
  lastErrorMessage: string | null;

  /** Redacted request/response payloads kept for audit and disputes. */
  @Column({ name: 'request_payload', type: 'jsonb', nullable: true })
  requestPayload: Record<string, unknown> | null;

  @Column({ name: 'response_payload', type: 'jsonb', nullable: true })
  responsePayload: Record<string, unknown> | null;

  @OneToMany(() => ShipmentEvent, (event) => event.shipment)
  events: ShipmentEvent[];
}
