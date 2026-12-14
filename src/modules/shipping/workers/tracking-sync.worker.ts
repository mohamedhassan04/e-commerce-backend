import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ShippingService } from '../shipping.service';
import { PacketaConfig } from '../providers/packeta/packeta.config';

@Injectable()
export class TrackingSyncWorker {
  private readonly logger = new Logger(TrackingSyncWorker.name);
  private running = false;

  constructor(
    private readonly shippingService: ShippingService,
    private readonly config: PacketaConfig,
  ) {}

  // Packeta has no webhooks enabled by default, so we poll.
  @Interval(30 * 60_000)
  async tick(): Promise<void> {
    if (!this.config.enabled || this.running) return;
    this.running = true;
    try {
      const synced = await this.shippingService.syncTrackingBatch(50);
      if (synced > 0) {
        this.logger.log(`Synchronized tracking for ${synced} shipment(s).`);
      }
    } catch (error) {
      this.logger.error(
        'Tracking sync tick failed',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.running = false;
    }
  }
}
