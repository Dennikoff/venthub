/**
 * Minimal gettext‑style i18n: the Russian source text is the key, `en` maps it to English.
 * Pure TypeScript (no React Native imports) so domain modules and tests can use `t()`.
 *
 * The current language is module state; the app remounts its tree when it changes,
 * so every `t()` call re‑runs during render. Never call `t()` at module top level.
 */
import { en } from './en';

export type Lang = 'ru' | 'en';
export type LangPref = 'system' | Lang;

let current: Lang = 'ru';

export function setLanguage(lang: Lang) {
  current = lang;
}

export function getLanguage(): Lang {
  return current;
}

/** BCP‑47 tag for number/date formatting. */
export const locale = () => (current === 'en' ? 'en-GB' : 'ru-RU');

/** Translate `ru` (the key) and fill `{name}` placeholders from `params`. */
export function t(ru: string, params?: Record<string, string | number | null | undefined>): string {
  const text = current === 'en' ? (en[ru] ?? ru) : ru;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k] ?? '') : m));
}

/** Resolve the effective language from the preference and the device language code. */
export function resolveLanguage(pref: LangPref, deviceLanguage: string | null | undefined): Lang {
  if (pref !== 'system') return pref;
  return deviceLanguage?.toLowerCase().startsWith('ru') ? 'ru' : 'en';
}
