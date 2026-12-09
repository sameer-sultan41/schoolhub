/** Locales shipped at launch; a tenant may enable a subset (tech-stack.md §3). */
export const SUPPORTED_LOCALES = ["en", "ur"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export function isSupportedLocale(value: string): value is SupportedLocale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** Urdu is RTL; layouts must use logical properties so this is the only switch needed. */
export function directionFor(locale: string): "ltr" | "rtl" {
  return locale === "ur" ? "rtl" : "ltr";
}
