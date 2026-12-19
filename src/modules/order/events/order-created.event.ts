import { OrderEmailData } from 'src/shared/send-mail/templates/order-email';
import { OrderAdminEmailData } from 'src/shared/send-mail/templates/order-admin';

export class OrderCreatedEvent {
  constructor(
    public readonly orderId: string,
    public readonly recipientEmail: string,
    public readonly emailData: OrderEmailData,
    public readonly adminData: OrderAdminEmailData,
  ) {}
}
