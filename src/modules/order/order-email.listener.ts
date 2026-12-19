import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { EmailService } from 'src/shared/send-mail/mail.service';
import { OrderService } from './order.service';
import { OrderCreatedEvent } from './events/order-created.event';
import { OrderStatusUpdatedEvent } from './events/order-status-updated.event';

@Injectable()
export class OrderEmailListener {
  private readonly logger = new Logger(OrderEmailListener.name);

  constructor(
    private readonly emailService: EmailService,
    private readonly orderService: OrderService,
    private readonly configService: ConfigService,
  ) {}

  @OnEvent('order.created', { async: true, suppressErrors: true })
  async handleOrderCreated(event: OrderCreatedEvent): Promise<void> {
    try {
      await this.emailService.sendOrderEmail(
        event.recipientEmail,
        event.emailData,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send order confirmation email for order ${event.orderId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    const adminEmail = this.configService.get<string>('ADMIN_EMAIL');
    if (!adminEmail) {
      this.logger.warn(
        'ADMIN_EMAIL is not configured; skipping order admin notification.',
      );
      return;
    }

    try {
      await this.emailService.sendOrderAdminEmail(adminEmail, event.adminData);
    } catch (error) {
      this.logger.error(
        `Failed to send order admin notification for order ${event.orderId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  @OnEvent('order.status.updated', { async: true, suppressErrors: true })
  async handleOrderStatusUpdated(event: OrderStatusUpdatedEvent): Promise<void> {
    try {
      const emailData = await this.orderService.prepareDeliveredEmailData(
        event.orderId,
        event.emailData,
      );
      await this.emailService.sendOrderStatusUpdateEmail(
        event.recipientEmail,
        emailData,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send order status update email for order ${event.orderId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
