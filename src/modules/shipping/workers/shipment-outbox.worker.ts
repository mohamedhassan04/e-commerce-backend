import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ShippingService } from '../shipping.service';
import { PacketaConfig } from '../providers/packeta/packeta.config';

@Injectable()
export class ShipmentOutboxWorker {
  private readonly logger = new Logger(ShipmentOutboxWorker.name);
  private running = false;

  constructor(
    private readonly shippingService: ShippingService,
    private readonly config: PacketaConfig,
  ) {}

  @Interval(60_000)
  async tick(): Promise<void> {
    if (!this.config.enabled || this.running) return;
    this.running = true;
    try {
      const dispatched = await this.shippingService.dispatchPending(5);
      if (dispatched > 0) {
        this.logger.log(`Dispatched ${dispatched} Packeta shipment(s).`);
      }
    } catch (error) {
      this.logger.error(
        'Shipment outbox tick failed',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.running = false;
    }
  }
}
