import { ur } from "./ur";

export const LOCALES = ["en", "ur"] as const;
export type Locale = (typeof LOCALES)[number];

export const LOCALE_NAME: Record<Locale, string> = { en: "English", ur: "اردو (Urdu)" };

const RTL = new Set<Locale>(["ur"]);

export function asLocale(value: string | null | undefined): Locale {
  return (LOCALES as readonly string[]).includes(value ?? "") ? (value as Locale) : "en";
}

export function dirOf(locale: Locale): "rtl" | "ltr" {
  return RTL.has(locale) ? "rtl" : "ltr";
}

const DICTS: Record<Locale, Record<string, string>> = { en: {}, ur };

/** Marks a string for translation where it is defined; it is translated later with t(). */
export const msg = (text: string): string => text;

export type Vars = Record<string, string | number>;
export type TFunction = (key: string, vars?: Vars) => string;

/**
 * Messages are keyed by their English text, so English needs no dictionary and an
 * untranslated string falls back to readable English. `{name}` placeholders are filled from `vars`.
 */
export function translator(locale: Locale): TFunction {
  const dict = DICTS[locale];
  return (key, vars) => {
    const text = dict[key] ?? key;
    return vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;
  };
}

/** Keys missing from a locale's dictionary (used by the dictionary test). */
export function missingKeys(locale: Locale, keys: string[]): string[] {
  return keys.filter((k) => !(k in DICTS[locale]));
}
