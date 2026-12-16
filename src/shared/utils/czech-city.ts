/**
 * The storefront's city field is a picker of the 14 Czech regions. Older
 * clients and records may send a region code ("PHA") or an English name
 * ("Prague"), so the backend always normalises to the full Czech name before
 * saving — independent of the language used on the website.
 */
const REGIONS: Array<{ code: string; cz: string; en: string }> = [
  { code: 'PHA', cz: 'Praha', en: 'Prague' },
  { code: 'STC', cz: 'Středočeský', en: 'Central Bohemian' },
  { code: 'JHC', cz: 'Jihočeský', en: 'South Bohemian' },
  { code: 'PLK', cz: 'Plzeňský', en: 'Plzeň' },
  { code: 'KVK', cz: 'Karlovarský', en: 'Karlovy Vary' },
  { code: 'ULK', cz: 'Ústecký', en: 'Ústí nad Labem' },
  { code: 'LBK', cz: 'Liberecký', en: 'Liberec' },
  { code: 'HKK', cz: 'Královéhradecký', en: 'Hradec Králové' },
  { code: 'PAK', cz: 'Pardubický', en: 'Pardubice' },
  { code: 'VYS', cz: 'Vysočina', en: 'Vysočina' },
  { code: 'JHM', cz: 'Jihomoravský', en: 'South Moravian' },
  { code: 'OLK', cz: 'Olomoucký', en: 'Olomouc' },
  { code: 'ZLK', cz: 'Zlínský', en: 'Zlín' },
  { code: 'MSK', cz: 'Moravskoslezský', en: 'Moravian-Silesian' },
];

const normalizeKey = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

const CZECH_NAME_BY_KEY = new Map<string, string>();
for (const region of REGIONS) {
  for (const key of [region.code, region.cz, region.en]) {
    CZECH_NAME_BY_KEY.set(normalizeKey(key), region.cz);
  }
}

/**
 * Returns the full Czech region name for a known region code or localized
 * name. Free-text values are returned trimmed and unchanged.
 */
export function normalizeCzechCity(value: string | null | undefined): string {
  const original = (value ?? '').trim();
  if (!original) return '';
  return CZECH_NAME_BY_KEY.get(normalizeKey(original)) ?? original;
}
