import { InvoiceData } from '../invoice-data';
import { renderEmailLayout } from './email-layout';

const STATUS_LABELS: Record<string, { en: string; cz: string }> = {
  PENDING: { en: 'Pending', cz: 'Čeká na vyřízení' },
  CONFIRMED: { en: 'Confirmed', cz: 'Potvrzeno' },
  SHIPPED: { en: 'Shipped', cz: 'Odesláno' },
  DELIVERED: { en: 'Delivered', cz: 'Doručeno' },
  CANCELLED: { en: 'Cancelled', cz: 'Zrušeno' },
};

const STATUS_COLORS: Record<string, string> = {
  PENDING: '#c96d33',
  CONFIRMED: '#3c5243',
  SHIPPED: '#3c5243',
  DELIVERED: '#1d3124',
  CANCELLED: '#66766c',
};

export interface OrderStatusUpdateEmailData {
  language?: 'cz' | 'en';
  ref: string;
  clientName: string;
  status: string;
  /** Present for the delivered email: PDF attached to the message. */
  invoice?: InvoiceData;
  /** Signed public download link included as a button in the email. */
  invoiceDownloadUrl?: string;
}

export function getOrderStatusUpdateTemplate(data: OrderStatusUpdateEmailData) {
  const language = data.language ?? 'en';
  const isCzech = language === 'cz';
  const isDelivered = data.status === 'DELIVERED';
  const copy = isCzech
    ? {
        eyebrow: `OBJEDNÁVKA ${data.ref}`,
        title: isDelivered
          ? 'Vaše objednávka byla doručena'
          : 'Změna stavu objednávky',
        greeting: 'Dobrý den',
        customer: 'zákazníku',
        deliveredMessage: 'Vaše objednávka byla úspěšně doručena.',
        updatedMessage: 'Stav vaší objednávky byl aktualizován.',
        invoiceTitle: 'Faktura je připravena',
        invoiceNote:
          'Fakturu najdete v příloze tohoto e-mailu. Můžete si ji také stáhnout tlačítkem níže.',
        invoiceButton: 'Stáhnout fakturu',
        questions: 'Potřebujete poradit? Odpovězte na tento e-mail.',
      }
    : {
        eyebrow: `ORDER ${data.ref}`,
        title: isDelivered
          ? 'Your order has been delivered'
          : 'An update on your order',
        greeting: 'Hello',
        customer: 'Customer',
        deliveredMessage: 'Your order has been delivered.',
        updatedMessage: 'The status of your order has been updated.',
        invoiceTitle: 'Your invoice is ready',
        invoiceNote:
          'Your invoice is attached to this email. You can also download it with the button below.',
        invoiceButton: 'Download invoice',
        questions: 'Need a hand? Just reply to this email.',
      };

  const greeting = `<p style="margin:0 0 10px;color:#1d3124;font-size:16px;line-height:1.6;">${copy.greeting} <strong>${data.clientName || copy.customer}</strong>,</p>`;
  const questions = `<p style="margin:24px 0 0;padding-top:18px;border-top:1px solid #e5e7dc;color:#66766c;font-size:13px;line-height:1.6;">${copy.questions}</p>`;

  if (isDelivered) {
    const invoiceUrl = data.invoiceDownloadUrl?.replace(/&/g, '&amp;');
    const invoiceSection =
      data.invoice || invoiceUrl
        ? `
    <div style="margin:0 0 22px;padding:24px;border:1px solid #dce4dc;border-radius:14px;background:#e2ece5;">
      <div style="color:#14231a;font-family:Georgia,'Times New Roman',serif;font-size:20px;font-weight:700;line-height:1.3;">${copy.invoiceTitle}</div>
      <p style="margin:8px 0 18px;color:#66766c;font-size:14px;line-height:1.65;">${copy.invoiceNote}</p>
      ${
        invoiceUrl
          ? `<a href="${invoiceUrl}" style="display:inline-block;padding:14px 26px;border-radius:999px;background:#1d3124;color:#faf9f1;font-size:14px;font-weight:700;text-decoration:none;">${copy.invoiceButton}</a>`
          : ''
      }
    </div>`
        : '';

    const content = `
    ${greeting}
    <p style="margin:0 0 22px;color:#66766c;font-size:15px;line-height:1.7;">${copy.deliveredMessage}</p>
    ${invoiceSection}
    ${questions}`;

    return renderEmailLayout({
      language,
      eyebrow: copy.eyebrow,
      title: copy.title,
      content,
    });
  }

  const statusLabel = STATUS_LABELS[data.status]?.[language] ?? data.status;
  const statusColor = STATUS_COLORS[data.status] ?? '#3c5243';
  const content = `
    ${greeting}
    <p style="margin:0 0 24px;color:#66766c;font-size:15px;line-height:1.7;">${copy.updatedMessage}</p>
    <div style="padding:25px 20px;border:1px solid #dce4dc;border-radius:12px;background:#e2ece5;text-align:center;">
      <p style="margin:0 0 12px;color:#66766c;font-size:10px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;">${data.ref}</p>
      <span style="display:inline-block;padding:11px 19px;border-radius:999px;background:${statusColor};color:#fff;font-size:13px;font-weight:700;letter-spacing:0.6px;">${statusLabel}</span>
    </div>
    ${questions}`;

  return renderEmailLayout({
    language,
    eyebrow: copy.eyebrow,
    title: copy.title,
    content,
  });
}
