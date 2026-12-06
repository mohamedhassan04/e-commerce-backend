import { createHash } from 'crypto';

export interface InvoiceData {
  number: string;
  issueDate: string;
  supplyDate: string;
  dueDate: string;
  paymentMethod: string;
  paymentReference: string;
  vatStatus: string;
  seller: {
    name: string;
    address: string;
    ico: string;
    dic: string;
    registry: string;
    email: string;
    phone: string;
    bankAccount: string;
  };
  buyer: {
    name: string;
    address: string;
    email: string;
    phone: string;
    businessIds: string;
  };
  items: {
    code: string;
    description: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
    vat: string;
  }[];
  itemsTotal: string;
  shipping: string;
  totalDue: string;
}

export function createInvoiceNumber(orderNumber: string, createdAt: Date): string {
  const orderParts = /^ORD-(\d{6})-([A-Z0-9]{6})$/.exec(orderNumber);
  const period = orderParts?.[1] ?? `${createdAt.getFullYear()}${String(createdAt.getMonth() + 1).padStart(2, '0')}`;
  const suffix = orderParts?.[2] ?? createHash('sha256').update(orderNumber).digest('hex').slice(0, 6).toUpperCase();
  return `fact-${period}-${suffix}`;
}

export function formatInvoiceDate(value: Date): string {
  return new Intl.DateTimeFormat('cs-CZ', {
    timeZone: 'Europe/Prague',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(value);
}

export function formatInvoiceMoney(value: number): string {
  return `${new Intl.NumberFormat('cs-CZ', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)} Kč`;
}
