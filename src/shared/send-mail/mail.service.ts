import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { MailerService } from '@nestjs-modules/mailer';
import { getForgotPasswordTemplate } from './templates/forgot-password.template';
import { getEmailVerificationTemplate } from './templates/activeAccount';
import { getEmailWelcomeTemplate } from './templates/welcome-email';
import { getOrderEmailTemplate, OrderEmailData } from './templates/order-email';
import {
  getOrderAdminEmailTemplate,
  OrderAdminEmailData,
} from './templates/order-admin';
import {
  getOrderStatusUpdateTemplate,
  OrderStatusUpdateEmailData,
} from './templates/order-status-update';
import {
  getWithdrawCustomerEmailTemplate,
  WithdrawCustomerEmailData,
} from './templates/withdraw-customer';
import {
  getWithdrawAdminEmailTemplate,
  WithdrawAdminEmailData,
} from './templates/withdraw-admin';
import {
  getContactAdminEmailTemplate,
  ContactAdminEmailData,
} from './templates/contact-admin';
import { apiError, ErrorCode } from '../errors/error-codes';
import { InvoicePdfService } from './invoice-pdf.service';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    private readonly mailerService: MailerService,
    private readonly invoicePdfService: InvoicePdfService,
  ) {}

  async sendEmailForgotPassword(
    email: string,
    resetCode: string,
    language: 'cz' | 'en' = 'en',
  ) {
    try {
      await this.mailerService.sendMail({
        to: email,
        subject: language === 'cz' ? 'Obnovení hesla' : 'Password reset',
        html: getForgotPasswordTemplate(resetCode, language),
      });
    } catch (error) {
      console.error('Error sending email:', error);
      throw new InternalServerErrorException(
        apiError(ErrorCode.EMAIL_SEND_FAILED),
      );
    }
  }

  async sendEmailCreateUserAccount(
    email: string,
    activeCode: string,
    language: 'cz' | 'en' = 'en',
  ) {
    try {
      await this.mailerService.sendMail({
        to: email,
        subject: language === 'cz' ? 'Ověření účtu' : 'Verify your account',
        html: getEmailVerificationTemplate(activeCode, language),
      });
    } catch (error) {
      console.log(error);
      throw new InternalServerErrorException(
        apiError(ErrorCode.EMAIL_SEND_FAILED),
      );
    }
  }

  async sendWelcomeEmails(
    name: string,
    email: string,
    tempPassword: string,
    language: 'cz' | 'en' = 'en',
  ) {
    try {
      await this.mailerService.sendMail({
        to: email,
        subject:
          language === 'cz'
            ? 'Vítejte na naší platformě'
            : 'Welcome to our platform',
        html: getEmailWelcomeTemplate(name, email, tempPassword, language),
      });
    } catch (error) {
      throw new InternalServerErrorException(
        apiError(ErrorCode.EMAIL_SEND_FAILED),
      );
    }
  }

  async sendOrderStatusUpdateEmail(
    to: string,
    data: OrderStatusUpdateEmailData,
  ) {
    await this.logAndRethrow(
      'order status update email',
      data.ref,
      async () => {
        const isDelivered = data.status === 'DELIVERED';
        let attachments:
          | { filename: string; content: Buffer; contentType: string }[]
          | undefined;
        if (isDelivered && data.invoice) {
          const invoicePdf = await this.invoicePdfService.createPdf(
            data.invoice,
          );
          attachments = [
            {
              filename: `${data.invoice.number}.pdf`,
              content: invoicePdf,
              contentType: 'application/pdf',
            },
          ];
        }
        const subject = isDelivered
          ? `${data.language === 'cz' ? 'Objednávka doručena' : 'Order delivered'} - ${data.ref}`
          : `${data.language === 'cz' ? 'Aktualizace stavu objednávky' : 'Order Status Update'} - ${data.ref}`;
        await this.mailerService.sendMail({
          to,
          subject,
          html: getOrderStatusUpdateTemplate(data),
          ...(attachments ? { attachments } : {}),
        });
      },
    );
  }

  async sendOrderEmail(to: string, data: OrderEmailData) {
    await this.logAndRethrow(
      'order confirmation email',
      data.ref,
      async () => {
        await this.mailerService.sendMail({
          to,
          subject: `${data.language === 'cz' ? 'Potvrzení objednávky' : 'Order Confirmation'} - ${data.ref}`,
          html: getOrderEmailTemplate(data),
        });
      },
    );
  }

  async sendOrderAdminEmail(to: string, data: OrderAdminEmailData) {
    await this.logAndRethrow(
      'order admin notification email',
      data.ref,
      async () => {
        await this.mailerService.sendMail({
          to,
          subject: `${data.language === 'cz' ? 'Nová objednávka' : 'New order'} - ${data.ref}`,
          html: getOrderAdminEmailTemplate(data),
        });
      },
    );
  }

  async sendWithdrawCustomerEmail(to: string, data: WithdrawCustomerEmailData) {
    await this.logAndRethrow(
      'withdrawal confirmation email',
      data.orderNumber,
      async () => {
        await this.mailerService.sendMail({
          to,
          subject: `${data.language === 'cz' ? 'Potvrzení odstoupení od smlouvy' : 'Withdrawal request confirmation'} - ${data.orderNumber}`,
          html: getWithdrawCustomerEmailTemplate(data),
        });
      },
    );
  }

  async sendWithdrawAdminEmail(to: string, data: WithdrawAdminEmailData) {
    await this.logAndRethrow(
      'withdrawal admin email',
      data.orderNumber,
      async () => {
        await this.mailerService.sendMail({
          to,
          subject: `${data.language === 'cz' ? 'Nová žádost o odstoupení od smlouvy' : 'New withdrawal request'} - ${data.orderNumber}`,
          html: getWithdrawAdminEmailTemplate(data),
        });
      },
    );
  }

  async sendContactAdminEmail(to: string, data: ContactAdminEmailData) {
    await this.logAndRethrow(
      'contact form admin email',
      'contact form',
      async () => {
        await this.mailerService.sendMail({
          to,
          replyTo: data.email,
          subject: `${data.language === 'cz' ? 'Nová zpráva z kontaktního formuláře' : 'New message from the contact form'} - ${data.name}`,
          html: getContactAdminEmailTemplate(data),
        });
      },
    );
  }

  private async logAndRethrow<T>(
    operation: string,
    reference: string,
    action: () => Promise<T>,
  ): Promise<T> {
    try {
      return await action();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const stack = error instanceof Error ? error.stack : undefined;
      this.logger.error(
        `Failed to send ${operation} (${reference}): ${detail}`,
        stack,
      );
      throw error;
    }
  }
}
