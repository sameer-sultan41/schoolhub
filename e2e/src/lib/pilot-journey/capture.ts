import type { Page } from "@playwright/test";
import { LOCALE_COOKIE_NAME } from "@/constants";
import { env } from "@/env";
import { PASSWORD_MARK } from "./people";

/** Under `e2e/`, where Playwright runs; gitignored, and uploaded by a capture run. */
const SHOTS_DIR = "guide-shots";

/** What may never be in a published picture, wherever it appears on the page. */
const SECRETS = ["/accept-invite#", PASSWORD_MARK];

/** Toasts belong to the step before, and stay in the language they were raised in. */
const HIDE_TOASTS = "[data-sonner-toaster] { visibility: hidden !important; }";

/** The page's text and what its fields show; a password field shows only dots. */
async function readableText(page: Page): Promise<string> {
  const fields = await page
    .locator("input:not([type=password]), textarea")
    .evaluateAll((found) =>
      found.map((field) => (field as HTMLInputElement | HTMLTextAreaElement).value),
    );
  return [await page.locator("body").innerText(), ...fields].join("\n");
}

async function save(page: Page, locale: "en" | "ur", name: string): Promise<void> {
  // A picture of grey loading blocks shows a reader nothing.
  await page.waitForFunction(() => !document.querySelector("[data-slot=skeleton]"));
  const text = await readableText(page);
  if (SECRETS.some((secret) => text.includes(secret))) {
    throw new Error(`guide picture ${name} would show an invitation link or a password`);
  }
  await page.screenshot({
    path: `${SHOTS_DIR}/${locale}/${name}.png`,
    animations: "disabled",
    style: HIDE_TOASTS,
  });
}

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
  // Off the last thing clicked, which stays highlighted, and which mirrors away under Urdu.
  await page.mouse.move(0, 0);
  await save(page, "en", name);
  await showIn(page, "ur");
  await save(page, "ur", name);
  await showIn(page, "en");
}
