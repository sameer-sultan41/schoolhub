import { tenantOrigin } from "@/env";
import { expect, test } from "@/fixtures";
import {
  ADMISSIONS_CLASS_ID,
  ADMISSIONS_TOKEN,
  stubPublicAdmissions,
} from "@/mocks/domains/public-admissions";

/**
 * The admissions happy path in the browser: the apply form, a submit, the private tracking link
 * on the confirmation, and the tracking page it opens.
 *
 * The renderer's server-side reads come from `scripts/tenant-lookup-stub.mjs` (one fixture school,
 * `e2e-admissions`); the browser's calls to the API are answered by `stubPublicAdmissions`. What a
 * stub cannot prove (the real API's validation, RLS, the Turnstile verifier) is covered by the
 * backend tests and the live lane.
 */

const school = tenantOrigin("e2e-admissions");
const TOKEN = ADMISSIONS_TOKEN;
const CLASS_ID = ADMISSIONS_CLASS_ID;

test.describe("admissions apply to tracking", () => {
  test("an applicant submits, copies the tracking link and follows it", async ({ page }) => {
    const { sentTokens } = await stubPublicAdmissions(page);

    await page.goto(`${school}/apply`);
    await expect(page.getByRole("heading", { name: "Apply online" })).toBeVisible();

    await page.getByLabel("Applicant's full name").fill("Zain Ali");
    await page.getByLabel("Date of birth").fill("2018-04-02");
    await page.getByLabel("Class applying for").selectOption(CLASS_ID);
    await page.getByLabel("Parent or guardian's name").fill("Ali Raza");
    await page.getByLabel("Phone").fill("03001234567");
    await page.getByRole("button", { name: "Submit application" }).click();

    await expect(page.getByRole("heading", { name: "Application submitted" })).toBeVisible();
    // The link is absolute, on this host, with the token in the fragment only.
    await expect(page.getByText(`${school}/admissions/track#t=${TOKEN}`)).toBeVisible();

    await page.getByRole("link", { name: "Open my tracking page" }).click();

    await expect(page).toHaveURL(`${school}/admissions/track#t=${TOKEN}`);
    await expect(page.getByText("APP-2027-0001")).toBeVisible();
    await expect(page.getByText("Birth certificate")).toBeVisible();
    await expect(page.getByLabel("Upload Birth certificate")).toBeVisible();
    expect(sentTokens).toContain(TOKEN);
  });

  test("the tracking page is private: no referrer, not indexed", async ({ page }) => {
    await stubPublicAdmissions(page);

    const response = await page.goto(`${school}/admissions/track#t=${TOKEN}`);

    expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });
});
