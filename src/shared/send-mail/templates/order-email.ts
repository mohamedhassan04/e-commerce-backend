import { formatPrice } from 'src/shared/utils/utils';
import { renderEmailLayout } from './email-layout';

export interface OrderEmailData {
  language?: 'cz' | 'en';
  ref: string;
  clientName: string;
  totalTTC: number;
  guestTrackingUrl?: string;
}

export function getOrderEmailTemplate(data: OrderEmailData) {
  const language = data.language ?? 'en';
  const isCzech = language === 'cz';
  const copy = isCzech
    ? {
        eyebrow: `OBJEDNÁVKA ${data.ref}`,
        title: 'Děkujeme za vaši objednávku',
        greeting: 'Dobrý den',
        customer: 'zákazníku',
        intro: 'Vaše objednávka byla úspěšně přijata.',
        total: 'Celkem',
        invoiceTitle: 'Faktura',
        invoiceNote:
          'Fakturu vám pošleme e-mailem, jakmile bude objednávka doručena.',
        questions: 'Potřebujete poradit? Odpovězte na tento e-mail.',
        trackingTitle: 'Sledovat objednávku',
        trackingDescription:
          'Průběh své objednávky můžete bezpečně sledovat na tomto soukromém odkazu.',
        trackingButton: 'Sledovat objednávku',
        trackingExpiry:
          'Odkaz platí 3 dny a přestane fungovat ve chvíli, kdy objednávku odešleme.',
      }
    : {
        eyebrow: `ORDER ${data.ref}`,
        title: 'Thank you for your order',
        greeting: 'Hello',
        customer: 'Customer',
        intro: 'Your order has been placed successfully.',
        total: 'Total',
        invoiceTitle: 'Invoice',
        invoiceNote:
          'We will email your invoice as soon as your order is delivered.',
        questions: 'Need a hand? Just reply to this email.',
        trackingTitle: 'Track your order',
        trackingDescription:
          'Use this private link to check the progress of your guest order.',
        trackingButton: 'View order progress',
        trackingExpiry:
          'This link is valid for 3 days and expires as soon as your order ships.',
      };

  const totalSection = `
    <div style="margin:0 0 22px;padding:20px 22px;border:1px solid #dce4dc;border-radius:14px;background:#e2ece5;">
      <div style="color:#3c5243;font-size:13px;font-weight:700;line-height:1.4;">${copy.total}</div>
      <div style="margin-top:6px;color:#14231a;font-family:Georgia,'Times New Roman',serif;font-size:28px;font-weight:700;line-height:1.25;">${formatPrice(data.totalTTC)}</div>
    </div>`;

  const invoiceSection = `
    <div style="margin:0 0 22px;padding:20px 22px;border:1px solid #e5e7dc;border-radius:12px;background:#f3f3e9;">
      <div style="color:#1d3124;font-size:15px;font-weight:700;">${copy.invoiceTitle}</div>
      <p style="margin:7px 0 0;color:#66766c;font-size:13px;line-height:1.6;">${copy.invoiceNote}</p>
    </div>`;

  const trackingUrl = data.guestTrackingUrl?.replace(/&/g, '&amp;');
  const trackingSection = trackingUrl
    ? `
      <div style="margin:0 0 22px;padding:20px 22px;border:1px solid #dce4dc;border-radius:12px;background:#e2ece5;">
        <div style="color:#1d3124;font-size:15px;font-weight:700;">${copy.trackingTitle}</div>
        <p style="margin:7px 0 0;color:#66766c;font-size:13px;line-height:1.6;">${copy.trackingDescription}</p>
        <a href="${trackingUrl}" style="display:inline-block;margin-top:15px;padding:12px 21px;border-radius:999px;background:#1d3124;color:#faf9f1;font-size:13px;font-weight:700;text-decoration:none;">${copy.trackingButton}</a>
        <p style="margin:13px 0 0;color:#66766c;font-size:11px;line-height:1.5;">${copy.trackingExpiry}</p>
      </div>`
    : '';

  const content = `
    <p style="margin:0 0 10px;color:#1d3124;font-size:16px;line-height:1.6;">${copy.greeting} <strong>${data.clientName || copy.customer}</strong>,</p>
    <p style="margin:0 0 22px;color:#66766c;font-size:15px;line-height:1.7;">${copy.intro}</p>
    ${totalSection}
    ${invoiceSection}
    ${trackingSection}
    <p style="margin:24px 0 0;padding-top:18px;border-top:1px solid #e5e7dc;color:#66766c;font-size:13px;line-height:1.6;">${copy.questions}</p>`;

  return renderEmailLayout({
    language,
    eyebrow: copy.eyebrow,
    title: copy.title,
    content,
  });
}
