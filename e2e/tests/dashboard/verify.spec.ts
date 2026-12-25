import { LOCALE_COOKIE_NAME } from "@/constants";
import { API_ROUTE_GLOB, env } from "@/env";
import { expect, test } from "@/fixtures";
import {
  buildPublicCertificate,
  CERTIFICATE_CODE,
  CERTIFICATE_VERIFY_PATH,
  CertificateVerificationStore,
  certificateVerificationModule,
  fail,
  type MockApi,
  type PublicCertificateRecord,
  VERIFY_REFUSALS,
} from "@/mocks";

/**
 * The public certificate check against a stubbed API: `/verify` opens for anyone without a
 * redirect, asks with the code alone, and says each result in words. Whether the server finds the
 * right certificate, and says "revoked" once it is, belongs to the Django suite and to
 * `tests/live/certificates.spec.ts`.
 */

const PHONE = { width: 390, height: 844 };
const VALID = "This certificate is valid";
const UNAVAILABLE = "Not checked: the check is not available right now";
const SAYS_NOTHING = "This says nothing about the certificate.";

function stubCheck(mockApi: MockApi, certificate: Partial<PublicCertificateRecord> = {}) {
  const store = new CertificateVerificationStore({
    [CERTIFICATE_CODE]: buildPublicCertificate(certificate),
  });
  mockApi.use(certificateVerificationModule(store));
  return store;
}

test.describe("opening a certificate's link", () => {
  test("a signed-out reader sees the result and is asked for nothing", async ({
    page,
    mockApi,
    verifyPage,
  }) => {
    const store = stubCheck(mockApi);
    const asked = page.waitForRequest((request) => request.url().includes(CERTIFICATE_VERIFY_PATH));

    const response = await page.goto(verifyPage.link(CERTIFICATE_CODE));

    await expect(verifyPage.verdict).toHaveText(VALID);
    for (const fact of ["Bonafide certificate", "Ayesha Khan", "City School"]) {
      await expect(verifyPage.result.getByText(fact, { exact: true })).toBeVisible();
    }
    await expect(page).toHaveURL(verifyPage.link(CERTIFICATE_CODE));
    expect(store.askedCodes).toEqual([CERTIFICATE_CODE]);
    // One request to the API in all: no session is looked for and no refresh is tried.
    expect(mockApi.calls).toHaveLength(1);
    const headers = await (await asked).allHeaders();
    expect(headers.authorization).toBeUndefined();
    expect(headers.referer).toBeUndefined();

    expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
    expect(response?.headers()["x-frame-options"]).toBe("DENY");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });

  test("a signed-in reader stays on the page and is not identified", async ({
    page,
    mockApi,
    verifyPage,
    signedIn: _signedIn,
  }) => {
    stubCheck(mockApi);

    await page.goto(verifyPage.link(CERTIFICATE_CODE));

    await expect(verifyPage.verdict).toHaveText(VALID);
    await expect(page).toHaveURL(verifyPage.link(CERTIFICATE_CODE));
    expect(mockApi.calls).toHaveLength(1);
  });

  test("a 401 signs nobody out and is not a verdict", async ({
    page,
    mockApi,
    verifyPage,
    signedIn: _signedIn,
  }) => {
    stubCheck(mockApi).refusal = fail(401, "Authentication credentials were not provided.");

    await page.goto(verifyPage.link(CERTIFICATE_CODE));

    await expect(verifyPage.verdict).toHaveText(UNAVAILABLE);
    await expect(page).toHaveURL(verifyPage.link(CERTIFICATE_CODE));
    expect(mockApi.calls).toHaveLength(1);
  });

  for (const [status, verdict] of [
    ["expired", "Not valid: this certificate has expired"],
    ["revoked", "Not valid: this certificate has been revoked"],
  ] as const) {
    test(`a certificate that is ${status} is called not valid in words`, async ({
      page,
      mockApi,
      verifyPage,
    }) => {
      stubCheck(mockApi, { status });

      await page.goto(verifyPage.link(CERTIFICATE_CODE));

      await expect(verifyPage.verdict).toHaveText(verdict);
      await expect(verifyPage.result).toContainText("Ayesha Khan");
      await expect(verifyPage.result).not.toContainText(VALID);
    });
  }
});

test.describe("a check that gives no certificate", () => {
  test("an unknown code is not found", async ({ page, mockApi, verifyPage }) => {
    stubCheck(mockApi);

    await page.goto(verifyPage.link("not-a-real-code"));

    await expect(verifyPage.verdict).toHaveText("Not found: no certificate has this code");
    await expect(verifyPage.retry).toBeHidden();
  });

  for (const [name, refusal, verdict] of [
    [
      "too many checks",
      VERIFY_REFUSALS.throttled,
      "Not checked: too many checks from your connection",
    ],
    ["a server error", VERIFY_REFUSALS.broken, UNAVAILABLE],
  ] as const) {
    test(`${name} is said to be no verdict, and can be tried again`, async ({
      page,
      mockApi,
      verifyPage,
    }) => {
      const store = stubCheck(mockApi);
      store.refusal = refusal;

      await page.goto(verifyPage.link(CERTIFICATE_CODE));

      await expect(verifyPage.verdict).toHaveText(verdict);
      await expect(verifyPage.result).toContainText(SAYS_NOTHING);
      // The page does not spend more of the shared allowance by itself.
      expect(store.askedCodes).toHaveLength(1);

      store.refusal = null;
      await verifyPage.retry.click();
      await expect(verifyPage.result).toBeFocused();

      await expect(verifyPage.verdict).toHaveText(VALID);
      expect(store.askedCodes).toEqual([CERTIFICATE_CODE, CERTIFICATE_CODE]);
    });
  }

  test("a network failure is never shown as not found", async ({ page, verifyPage }) => {
    await page.route(API_ROUTE_GLOB, (route) => route.abort());

    await page.goto(verifyPage.link(CERTIFICATE_CODE));

    await expect(verifyPage.verdict).toHaveText(UNAVAILABLE);
    await expect(verifyPage.result).toContainText(SAYS_NOTHING);
  });
});

test.describe("typing a code", () => {
  test("a pasted link is checked, and its code never enters the address", async ({
    page,
    mockApi,
    verifyPage,
  }) => {
    const store = stubCheck(mockApi);
    await verifyPage.goto();
    await expect(verifyPage.verdict).toBeHidden();

    await verifyPage.submit.click();
    await expect(
      verifyPage.alert.getByText("Enter the code printed on the certificate."),
    ).toBeVisible();
    expect(store.askedCodes).toEqual([]);

    await verifyPage.check(`https://app.schoolhub.example${verifyPage.link(CERTIFICATE_CODE)}`);

    await expect(verifyPage.verdict).toHaveText(VALID);
    expect(store.askedCodes).toEqual([CERTIFICATE_CODE]);
    await expect(page).toHaveURL(verifyPage.path);
  });

  test("a typed code replaces the link's result", async ({ page, mockApi, verifyPage }) => {
    stubCheck(mockApi);
    await page.goto(verifyPage.link(CERTIFICATE_CODE));
    await expect(verifyPage.verdict).toHaveText(VALID);

    await verifyPage.codeField.fill("another-code");
    await expect(verifyPage.verdict).toBeHidden();
    await expect(page).toHaveURL(verifyPage.path);

    await verifyPage.submit.click();

    await expect(verifyPage.verdict).toHaveText("Not found: no certificate has this code");
    await expect(page).toHaveURL(verifyPage.path);
  });
});

test.describe("in Urdu", () => {
  test("the reader switches the language, and the page turns right to left", async ({
    page,
    mockApi,
    verifyPage,
  }) => {
    stubCheck(mockApi, { status: "revoked" });
    await page.goto(verifyPage.link(CERTIFICATE_CODE));
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

    await verifyPage.language("اردو").click();

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(verifyPage.heading).toHaveText("سرٹیفکیٹ کی تصدیق");
    await expect(verifyPage.verdict).toHaveText("کارآمد نہیں: یہ سرٹیفکیٹ کالعدم کیا جا چکا ہے");
    await expect(verifyPage.codeField).toHaveAttribute("dir", "ltr");
  });
});

test.describe("phone-width layout", () => {
  test.use({ viewport: PHONE });

  for (const locale of ["en", "ur"]) {
    test(`fits a 390px screen in ${locale}, with a name that has no spaces`, async ({
      page,
      mockApi,
      verifyPage,
    }) => {
      await page
        .context()
        .addCookies([{ name: LOCALE_COOKIE_NAME, value: locale, url: env.DASHBOARD_URL }]);
      stubCheck(mockApi, { holder_name: "A".repeat(120) });

      await page.goto(verifyPage.link(CERTIFICATE_CODE));

      await expect(verifyPage.verdict).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
