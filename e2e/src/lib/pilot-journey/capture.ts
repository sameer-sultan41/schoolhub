import type { Page } from "@playwright/test";
import { LOCALE_COOKIE_NAME } from "@/constants";
import { env } from "@/env";

/** Under `e2e/`, where Playwright runs; gitignored, and uploaded by a capture run. */
const SHOTS_DIR = "guide-shots";

/** What may never be in a published picture, wherever it appears on the page. */
const INVITATION_FRAGMENT = "/accept-invite#";

/**
 * Re-renders the page in `locale`, as the account menu's switch does (`use-select-locale.ts`:
 * the cookie, then `router.refresh()`), which keeps open dialogs and typed values. The router is
 * reached through a Next.js global that is not documented; only a capture run depends on it.
 */
async function showIn(page: Page, locale: "en" | "ur"): Promise<void> {
  await page
    .context()
    .addCookies([{ name: LOCALE_COOKIE_NAME, value: locale, url: new URL(page.url()).origin }]);
  await page.evaluate(() => {
    (window as unknown as { next: { router: { refresh: () => void } } }).next.router.refresh();
  });
  await page.waitForFunction((lang) => document.documentElement.lang === lang, locale);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

/**
 * Saves the screen as `guide-shots/{en,ur}/<name>.png` for the user guides. Does nothing in an
 * ordinary run, so the nightly lane stays fast.
 */
export async function shot(page: Page, name: string): Promise<void> {
  if (!env.CAPTURE_GUIDE) return;
  if ((await page.locator("body").innerText()).includes(INVITATION_FRAGMENT)) {
    throw new Error(`guide picture ${name} would show an invitation link`);
  }
  await page.screenshot({ path: `${SHOTS_DIR}/en/${name}.png`, animations: "disabled" });
  await showIn(page, "ur");
  await page.screenshot({ path: `${SHOTS_DIR}/ur/${name}.png`, animations: "disabled" });
  await showIn(page, "en");
}
