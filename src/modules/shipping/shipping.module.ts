import { Module, OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderShipment } from './entities/order-shipment.entity';
import { ShipmentEvent } from './entities/shipment-event.entity';
import { Order } from '../order/entities/order.entity';
import { ShippingController } from './shipping.controller';
import { ShippingService } from './shipping.service';
import { PacketaConfig } from './providers/packeta/packeta.config';
import { PacketaClient } from './providers/packeta/packeta.client';
import { ShipmentOutboxWorker } from './workers/shipment-outbox.worker';
import { TrackingSyncWorker } from './workers/tracking-sync.worker';

@Module({
  imports: [TypeOrmModule.forFeature([OrderShipment, ShipmentEvent, Order])],
  controllers: [ShippingController],
  providers: [
    PacketaConfig,
    PacketaClient,
    ShippingService,
    ShipmentOutboxWorker,
    TrackingSyncWorker,
  ],
  exports: [ShippingService, PacketaClient, PacketaConfig],
})
export class ShippingModule implements OnModuleInit {
  constructor(private readonly packetaConfig: PacketaConfig) {}

  /** Fail fast on startup when Packeta is enabled without credentials. */
  onModuleInit(): void {
    this.packetaConfig.assertReady();
  }
}
