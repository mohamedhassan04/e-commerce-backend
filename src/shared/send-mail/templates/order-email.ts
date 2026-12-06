import { formatPrice } from 'src/shared/utils/utils';
import { InvoiceData } from '../invoice-data';
import { renderEmailLayout } from './email-layout';

export interface OrderEmailData {
  language?: 'cz' | 'en';
  ref: string;
  clientName: string;
  items: {
    productName: string;
    quantity: number;
    priceTTC: number;
    originalPriceTTC?: number | null;
  }[];
  totalTTC: number;
  savings?: number;
  guestTrackingUrl?: string;
  invoice: InvoiceData;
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
        intro: 'Vaši objednávku jsme přijali. Níže najdete její přehled.',
        product: 'Produkt',
        quantity: 'Počet',
        total: 'Celkem',
        discount: 'Uplatněná sleva',
        questions: 'Potřebujete poradit? Odpovězte na tento e-mail.',
        trackingTitle: 'Sledovat objednávku',
        trackingDescription: 'Průběh své objednávky můžete bezpečně sledovat na tomto soukromém odkazu.',
        trackingButton: 'Sledovat objednávku',
        trackingExpiry: 'Odkaz platí 3 dny a přestane fungovat ve chvíli, kdy objednávku odešleme.',
      }
    : {
        eyebrow: `ORDER ${data.ref}`,
        title: 'Thank you for your order',
        greeting: 'Hello',
        customer: 'Customer',
        intro: 'We have received your order. Here is a summary for your records.',
        product: 'Product',
        quantity: 'Qty',
        total: 'Total',
        discount: 'Discount applied',
        questions: 'Need a hand? Just reply to this email.',
        trackingTitle: 'Track your order',
        trackingDescription: 'Use this private link to check the progress of your guest order.',
        trackingButton: 'View order progress',
        trackingExpiry: 'This link is valid for 3 days and expires as soon as your order ships.',
      };

  const itemRows = (data.items || [])
    .map((item, index) => {
      const original = item.originalPriceTTC;
      const formattedPrice =
        original != null && Number(original) > Number(item.priceTTC)
          ? `<span style="color:#66766c;text-decoration:line-through;font-weight:400;">${formatPrice(original)}</span><br/><strong style="color:#1d3124;">${formatPrice(item.priceTTC)}</strong>`
          : `<strong style="color:#1d3124;">${formatPrice(item.priceTTC)}</strong>`;

      return `
        <tr style="background:${index % 2 === 0 ? '#faf9f1' : '#f3f3e9'};">
          <td style="padding:14px 12px;border-bottom:1px solid #e5e7dc;color:#1d3124;font-size:14px;font-weight:600;">${item.productName}</td>
          <td style="padding:14px 12px;border-bottom:1px solid #e5e7dc;color:#66766c;font-size:14px;text-align:center;">${item.quantity}</td>
          <td style="padding:14px 12px;border-bottom:1px solid #e5e7dc;font-size:14px;text-align:right;white-space:nowrap;">${formattedPrice}</td>
        </tr>`;
    })
    .join('');

  const savings =
    data.savings != null && Number(data.savings) > 0 ? Number(data.savings) : 0;
  const savingsRow = savings
    ? `<tr>
        <td style="padding:14px 12px;color:#3c5243;font-size:13px;font-weight:600;">${copy.discount}</td>
        <td style="padding:14px 12px;color:#3c5243;font-size:13px;text-align:right;white-space:nowrap;">-${formatPrice(savings)}</td>
      </tr>`
    : '';

  const trackingUrl = data.guestTrackingUrl?.replace(/&/g, '&amp;');
  const trackingSection = trackingUrl
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0 0;border:1px solid #dce4dc;border-radius:12px;background:#e2ece5;">
        <tr><td style="padding:20px 22px;">
          <p style="margin:0 0 7px;color:#1d3124;font-size:15px;font-weight:700;">${copy.trackingTitle}</p>
          <p style="margin:0;color:#66766c;font-size:13px;line-height:1.6;">${copy.trackingDescription}</p>
          <a href="${trackingUrl}" style="display:inline-block;margin-top:16px;padding:12px 19px;border-radius:999px;background:#1d3124;color:#faf9f1;font-size:14px;font-weight:700;text-decoration:none;">${copy.trackingButton}</a>
          <p style="margin:13px 0 0;color:#66766c;font-size:11px;line-height:1.5;">${copy.trackingExpiry}</p>
        </td></tr>
      </table>`
    : '';

  const content = `
    <p style="margin:0 0 10px;color:#1d3124;font-size:16px;line-height:1.6;">${copy.greeting} <strong>${data.clientName || copy.customer}</strong>,</p>
    <p style="margin:0 0 24px;color:#66766c;font-size:15px;line-height:1.7;">${copy.intro}</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;border:1px solid #dce4dc;border-radius:12px;border-spacing:0;overflow:hidden;">
      <thead>
        <tr style="background:#e2ece5;">
          <th style="padding:11px 12px;color:#3c5243;font-size:10px;text-align:left;text-transform:uppercase;letter-spacing:1.2px;">${copy.product}</th>
          <th style="padding:11px 12px;color:#3c5243;font-size:10px;text-align:center;text-transform:uppercase;letter-spacing:1.2px;">${copy.quantity}</th>
          <th style="padding:11px 12px;color:#3c5243;font-size:10px;text-align:right;text-transform:uppercase;letter-spacing:1.2px;">${copy.total}</th>
        </tr>
      </thead>
      <tbody>${itemRows}</tbody>
    </table>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-spacing:0;">
      ${savingsRow}
      <tr>
        <td style="padding:17px 12px;border-top:2px solid #1d3124;color:#14231a;font-family:Georgia,'Times New Roman',serif;font-size:19px;font-weight:700;">${copy.total}</td>
        <td style="padding:17px 12px;border-top:2px solid #1d3124;color:#14231a;font-size:20px;font-weight:700;text-align:right;white-space:nowrap;">${formatPrice(data.totalTTC)}</td>
      </tr>
    </table>
    ${trackingSection}
    <p style="margin:24px 0 0;padding-top:18px;border-top:1px solid #e5e7dc;color:#66766c;font-size:13px;line-height:1.6;">${copy.questions}</p>`;

  return renderEmailLayout({
    language,
    eyebrow: copy.eyebrow,
    title: copy.title,
    content,
  });
}
