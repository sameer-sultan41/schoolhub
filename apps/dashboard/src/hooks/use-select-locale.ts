"use client";

import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";

import { LOCALE_COOKIE_MAX_AGE_SECONDS } from "@/lib/constants";
import { Cookies } from "@/lib/cookies";

/**
 * The viewer's language and the switch for it. The locale comes from a cookie read on the server
 * (`src/i18n/request.ts`), `<html lang>` and `dir` included, so the page is rendered again there.
 */
export function useSelectLocale() {
  const locale = useLocale();
  const router = useRouter();

  function selectLocale(next: string) {
    if (next === locale) return;
    document.cookie = `${Cookies.LOCALE}=${next}; path=/; max-age=${LOCALE_COOKIE_MAX_AGE_SECONDS}; samesite=lax`;
    router.refresh();
  }

  return { locale, selectLocale };
}
