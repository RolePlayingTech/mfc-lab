import { en } from './en.ts';
import { pl } from './pl.ts';
import type { Locale, TranslationDictionary } from './types.ts';

export type { AppMode, Locale, TranslationDictionary } from './types.ts';

export const DEFAULT_LOCALE: Locale = 'en';

export const SUPPORTED_LOCALES: readonly Locale[] = ['en', 'pl'] as const;

export const dictionaries: Record<Locale, TranslationDictionary> = {
  en,
  pl,
};

export function getDictionary(locale: Locale): TranslationDictionary {
  return dictionaries[locale] ?? dictionaries[DEFAULT_LOCALE];
}

export function detectInitialLocale(navigatorLanguage?: string): Locale {
  if (!navigatorLanguage) {
    return DEFAULT_LOCALE;
  }
  const normalized = navigatorLanguage.trim().toLowerCase();
  if (normalized === 'pl' || normalized.startsWith('pl-')) {
    return 'pl';
  }
  return 'en';
}

export function formatUnit(value: number, unit: string, fractionDigits = 2): string {
  if (!Number.isFinite(value)) {
    return `— ${unit}`;
  }
  return `${value.toFixed(fractionDigits)} ${unit}`;
}
