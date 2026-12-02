import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { MailerService } from '@nestjs-modules/mailer';
import { getForgotPasswordTemplate } from './templates/forgot-password.template';
import { getEmailVerificationTemplate } from './templates/activeAccount';
import { getEmailWelcomeTemplate } from './templates/welcome-email';
import { getOrderEmailTemplate, OrderEmailData } from './templates/order-email';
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

@Injectable()
export class EmailService {
  constructor(private readonly mailerService: MailerService) {}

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
    await this.mailerService.sendMail({
      to,
      subject: `${data.language === 'cz' ? 'Aktualizace stavu objednávky' : 'Order Status Update'} - ${data.ref}`,
      html: getOrderStatusUpdateTemplate(data),
    });
  }

  async sendOrderEmail(to: string, data: OrderEmailData) {
    await this.mailerService.sendMail({
      to,
      subject: `${data.language === 'cz' ? 'Potvrzení objednávky' : 'Order Confirmation'} - ${data.ref}`,
      html: getOrderEmailTemplate(data),
    });
  }

  async sendWithdrawCustomerEmail(to: string, data: WithdrawCustomerEmailData) {
    await this.mailerService.sendMail({
      to,
      subject: `${data.language === 'cz' ? 'Potvrzení odstoupení od smlouvy' : 'Withdrawal request confirmation'} - ${data.orderNumber}`,
      html: getWithdrawCustomerEmailTemplate(data),
    });
  }

  async sendWithdrawAdminEmail(to: string, data: WithdrawAdminEmailData) {
    await this.mailerService.sendMail({
      to,
      subject: `${data.language === 'cz' ? 'Nová žádost o odstoupení od smlouvy' : 'New withdrawal request'} - ${data.orderNumber}`,
      html: getWithdrawAdminEmailTemplate(data),
    });
  }

  async sendContactAdminEmail(to: string, data: ContactAdminEmailData) {
    await this.mailerService.sendMail({
      to,
      replyTo: data.email,
      subject: `${data.language === 'cz' ? 'Nová zpráva z kontaktního formuláře' : 'New message from the contact form'} - ${data.name}`,
      html: getContactAdminEmailTemplate(data),
    });
  }
}
