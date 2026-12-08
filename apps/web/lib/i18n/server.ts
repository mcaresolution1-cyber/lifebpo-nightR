import "server-only";
import { getSession } from "@/lib/session";
import { asLocale, type Locale, type TFunction, translator } from "./core";

/** The signed-in user's display language (English when signed out). */
export async function getLocale(): Promise<Locale> {
  const session = await getSession();
  return asLocale((session?.user as { locale?: string } | undefined)?.locale);
}

export async function getT(): Promise<TFunction> {
  return translator(await getLocale());
}
