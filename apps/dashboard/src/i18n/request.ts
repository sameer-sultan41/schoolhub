import { getRequestConfig } from "next-intl/server";
import { cookies } from "next/headers";
import type * as EnMessages from "../../messages/en.json";
import { Cookies } from "@/lib/cookies";
import { env } from "@/lib/env";
import { isSupportedLocale } from "@/lib/locale";

/** The shape every locale file under `messages/` is expected to match. */
type Messages = typeof EnMessages;

/**
 * next-intl without locale routing: the dashboard is a single-origin app whose language
 * follows the user/tenant preference, not the URL.
 *
 * The cookie is written by the account menu's language switch
 * (`components/user-menu.tsx`, not yet rebuilt). Writing it from the authenticated user's
 * own `locale` at sign-in is still to be done — until then a returning user gets the
 * default until they choose, which is why the switch exists at all.
 */
export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const requested = cookieStore.get(Cookies.LOCALE)?.value;
  const locale = requested && isSupportedLocale(requested) ? requested : env.DEFAULT_LOCALE;

  // A dynamic import with a computed specifier can't be resolved statically, so TS gives
  // it type `any` — asserted against en.json's shape. This assertion only describes *this*
  // value; it does not check any other locale file's real content — that check lives in
  // messages.types-check.ts, a file that exists purely to fail `tsc` if a locale diverges.
  // Cast the whole module object before touching `.default`, not after: asserting only
  // the final expression still leaves the intermediate `.default` access unsafely typed
  // as `any`.
  const messages = (await import(`../../messages/${locale}.json`)) as { default: Messages };

  return {
    locale,
    messages: messages.default,
    // Tenant timezone would be injected here once the tenant is resolved server-side.
    now: new Date(),
  };
});
