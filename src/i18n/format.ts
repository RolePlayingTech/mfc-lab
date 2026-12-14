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
  const normalized = Object.is(value, -0) ? 0 : value;
  return new Intl.NumberFormat(locale === 'pl' ? 'pl-PL' : 'en-US', options).format(normalized);
}

/**
 * Fixed-precision locale-aware formatter without thousands grouping (safe for scientific readouts
 * and eliminates signed negative zero like "-0.00").
 */
export function formatFixedLocale(
  value: number,
  digits: number,
  locale: Locale
): string {
  if (!Number.isFinite(value)) return '—';
  const eps = 0.5 * Math.pow(10, -digits);
  const safeVal = Math.abs(value) < eps ? 0 : value;
  return new Intl.NumberFormat(locale === 'pl' ? 'pl-PL' : 'en-US', {
    useGrouping: false,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(safeVal);
}

/**
 * Signed fixed-precision locale-aware formatter (prevents "-0.00", uses '+' for strictly positive).
 */
export function formatSignedLocale(
  value: number,
  digits: number,
  locale: Locale,
  unit = ''
): string {
  if (!Number.isFinite(value)) return unit ? `— ${unit}` : '—';
  const eps = 0.5 * Math.pow(10, -digits);
  const safeVal = Math.abs(value) < eps ? 0 : value;
  const prefix = safeVal > 0 ? '+' : '';
  const body = formatFixedLocale(safeVal, digits, locale);
  const suffix = unit === '%' ? '%' : unit ? ` ${unit}` : '';
  return `${prefix}${body}${suffix}`;
}

/** Formats a number in scientific notation using a decimal comma in Polish. */
export function formatExponentialLocale(
  value: number,
  fractionDigits: number,
  locale: Locale
): string {
  if (!Number.isFinite(value)) return '—';
  const safeVal = value === 0 ? 0 : value;
  const raw = safeVal.toExponential(fractionDigits);
  return locale === 'pl' ? raw.replace('.', ',') : raw;
}

/** Compact scientific number formatter for provenance drawers and axis labels (no thousands grouping). */
export function formatCompactLocaleNumber(value: number, locale: Locale): string {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs < 1e-2 || abs >= 1e5) return formatExponentialLocale(value, 2, locale);
  if (abs >= 100) return formatFixedLocale(value, 0, locale);
  if (abs >= 10) return formatFixedLocale(value, 1, locale);
  const prec = String(Number(value.toPrecision(3)));
  return locale === 'pl' ? prec.replace('.', ',') : prec;
}

/** Formats a length given in metres as µm below 1 mm and as mm otherwise. */
export function formatLengthM(valueM: number, locale: Locale): string {
  if (!Number.isFinite(valueM)) return '—';
  return valueM < 1e-3
    ? `${formatLocaleNumber(valueM * 1e6, locale, { maximumFractionDigits: 0 })} µm`
    : `${formatLocaleNumber(valueM * 1e3, locale, { maximumFractionDigits: 1 })} mm`;
}
