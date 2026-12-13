import type { Locale } from './types.ts';

/**
 * Locale-aware number formatting for user-facing values (PL uses a decimal comma, e.g. 1,3).
 * Keeps scientific data and catalogue IDs locale-independent; only presentation changes.
 */
export function formatLocaleNumber(
  value: number,
  locale: Locale,
  options: Intl.NumberFormatOptions = { maximumFractionDigits: 2 }
): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat(locale === 'pl' ? 'pl-PL' : 'en-US', options).format(value);
}

/** Formats a length given in metres as µm below 1 mm and as mm otherwise. */
export function formatLengthM(valueM: number, locale: Locale): string {
  if (!Number.isFinite(valueM)) return '—';
  return valueM < 1e-3
    ? `${formatLocaleNumber(valueM * 1e6, locale, { maximumFractionDigits: 0 })} µm`
    : `${formatLocaleNumber(valueM * 1e3, locale, { maximumFractionDigits: 1 })} mm`;
}
