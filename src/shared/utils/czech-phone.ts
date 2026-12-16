/**
 * Czech phone normalisation.
 *
 * Packeta expects the country prefix, even though we only deliver inside the
 * Czech Republic. Customers often type just the 9 local digits, so accept:
 *   777123456 · 777 123 456 · 420777123456 · +420777123456 · 00420777123456
 * and always return E.164 `+420XXXXXXXXX`. Returns undefined for anything that
 * is not a valid Czech number.
 */
export function normalizeCzechPhone(
  value: string | null | undefined,
): string | undefined {
  const raw = (value ?? '').trim();
  if (!raw) return undefined;
  // Only phone-shaped characters; reject letters and other country codes.
  if (!/^\+?[\d\s().-]+$/.test(raw)) return undefined;

  let digits = raw.replace(/\D/g, '');
  if (!digits) return undefined;

  if (raw.startsWith('+')) {
    if (!digits.startsWith('420')) return undefined;
    digits = digits.slice(3);
  } else if (digits.startsWith('00420')) {
    digits = digits.slice(5);
  } else if (digits.startsWith('420') && digits.length === 12) {
    digits = digits.slice(3);
  }

  // Czech numbers have 9 digits; the first digit is 2–9.
  if (!/^[2-9]\d{8}$/.test(digits)) return undefined;

  return `+420${digits}`;
}
