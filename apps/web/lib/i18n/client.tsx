"use client";

import { createContext, type ReactNode, useContext, useMemo } from "react";
import { type Locale, type TFunction, translator } from "./core";

const Ctx = createContext<{ locale: Locale; t: TFunction }>({ locale: "en", t: translator("en") });

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const value = useMemo(() => ({ locale, t: translator(locale) }), [locale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useT(): TFunction {
  return useContext(Ctx).t;
}

export function useLocale(): Locale {
  return useContext(Ctx).locale;
}
