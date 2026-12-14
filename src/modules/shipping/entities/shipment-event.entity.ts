import { Node } from 'src/shared/node/common.entity';
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  Unique,
} from 'typeorm';
import { OrderShipment } from './order-shipment.entity';

/** Append-only Packeta tracking history. */
@Entity('tb_shipment_events')
@Unique('UQ_tb_shipment_events_state', [
  'shipment',
  'statusCode',
  'occurredAt',
])
@Index('IDX_tb_shipment_events_shipment', ['shipment'])
export class ShipmentEvent extends Node {
  @ManyToOne(() => OrderShipment, (shipment) => shipment.events, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'shipment_id' })
  shipment: OrderShipment;

  @Column({ name: 'status_code', type: 'int' })
  statusCode: number;

  @Column({ name: 'code_text', type: 'varchar', length: 64 })
  codeText: string;

  @Column({ name: 'status_text', type: 'varchar', length: 255 })
  statusText: string;

  @Column({ name: 'branch_id', type: 'int', nullable: true })
  branchId: number | null;

  @Column({ name: 'destination_branch_id', type: 'int', nullable: true })
  destinationBranchId: number | null;

  @Column({
    name: 'external_tracking_code',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  externalTrackingCode: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}
