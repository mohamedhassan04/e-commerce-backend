import { renderEmailLayout } from './email-layout';

export interface OrderAdminEmailData {
  language?: 'cz' | 'en';
  ref: string;
}

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export function getOrderAdminEmailTemplate(data: OrderAdminEmailData) {
  const language = data.language ?? 'en';
  const isCzech = language === 'cz';
  const copy = isCzech
    ? {
        eyebrow: 'NOVÁ OBJEDNÁVKA',
        title: 'Nová objednávka',
        intro: 'Byla přijata nová objednávka.',
        orderNumberLabel: 'Číslo objednávky',
        action: 'Objednávku můžete zkontrolovat v administraci.',
      }
    : {
        eyebrow: 'NEW ORDER',
        title: 'New order',
        intro: 'A new order has been placed.',
        orderNumberLabel: 'Order number',
        action: 'You can review the order in the admin dashboard.',
      };

  const content = `
    <p style="margin:0 0 22px;color:#66766c;font-size:15px;line-height:1.7;">${copy.intro}</p>
    <div style="margin:0 0 24px;padding:20px 22px;border:1px solid #dce4dc;border-radius:14px;background:#e2ece5;">
      <div style="color:#3c5243;font-size:12px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;">${copy.orderNumberLabel}</div>
      <div style="margin-top:6px;color:#14231a;font-family:Georgia,'Times New Roman',serif;font-size:26px;font-weight:700;line-height:1.25;">${escapeHtml(data.ref)}</div>
    </div>
    <p style="margin:0;padding:18px 0 0;border-top:1px solid #e5e7dc;color:#66766c;font-size:13px;line-height:1.6;">${copy.action}</p>`;

  return renderEmailLayout({
    language,
    eyebrow: copy.eyebrow,
    title: copy.title,
    content,
  });
}
