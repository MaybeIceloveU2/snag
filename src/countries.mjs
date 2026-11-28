// The six idealo marketplaces Snag compares.
export const COUNTRIES = [
  { code: 'DE', name: 'Germany', flag: '🇩🇪', site: 'idealo.de', currency: 'EUR' },
  { code: 'AT', name: 'Austria', flag: '🇦🇹', site: 'idealo.at', currency: 'EUR' },
  { code: 'FR', name: 'France', flag: '🇫🇷', site: 'idealo.fr', currency: 'EUR' },
  { code: 'IT', name: 'Italy', flag: '🇮🇹', site: 'idealo.it', currency: 'EUR' },
  { code: 'ES', name: 'Spain', flag: '🇪🇸', site: 'idealo.es', currency: 'EUR' },
  { code: 'UK', name: 'United Kingdom', flag: '🇬🇧', site: 'idealo.co.uk', currency: 'GBP' },
];

export const COUNTRY_CODES = COUNTRIES.map((c) => c.code);

// UK prices are converted at a fixed rate so every country is compared in euros.
export const GBP_TO_EUR = Number(process.env.GBP_TO_EUR || 1.17);

export function toEur(amount, currency) {
  if (amount == null || Number.isNaN(Number(amount))) return null;
  const n = Number(amount);
  return currency === 'GBP' ? round2(n * GBP_TO_EUR) : round2(n);
}

export function round2(n) {
  return Math.round(n * 100) / 100;
}
