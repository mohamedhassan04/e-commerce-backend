import { Module } from '@nestjs/common';
import { EmailService } from './mail.service';
import { InvoicePdfService } from './invoice-pdf.service';

@Module({
  providers: [EmailService, InvoicePdfService],
  exports: [EmailService, InvoicePdfService],
})
export class SendMailModule {}
