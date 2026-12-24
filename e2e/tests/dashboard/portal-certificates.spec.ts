import { expect, test } from "@/fixtures";
import { buildGuardianUser } from "@/data/factories";
import {
  ALL_PORTAL_MODULES_ON,
  ALREADY_REQUESTED,
  buildIssuedPortalCertificate,
  buildPortalCertificate,
  NOT_CANCELLABLE,
  PORTAL_CERTIFICATE_IDS,
  PORTAL_IDS,
  portalCertificatesModule,
  PortalCertificatesStore,
  portalCertificateUrl,
  portalModule,
  PortalStore,
  type MockApi,
  type PortalCertificate,
} from "@/mocks";

/**
 * A guardian's certificates against a stubbed API, reached through the portal shell's tab. The
 * stub (`portalCertificatesModule`) answers with the server's shapes and refusals. That a guardian
 * reaches only their own children's certificates is the Django suite's job.
 */

const PHONE = { width: 390, height: 844 };
const BONAFIDE = "Bonafide certificate";
const CHARACTER = "Character certificate";

/** A fresh server per test, holding `certificates`. */
function stubCertificates(
  mockApi: MockApi,
  certificates: PortalCertificate[] = [],
): PortalCertificatesStore {
  const portal = new PortalStore();
  const store = new PortalCertificatesStore({ certificates });
  mockApi.use(portalModule(portal), portalCertificatesModule(portal, store));
  return store;
}

test.describe("a guardian's certificates", () => {
  test.use({ authUser: buildGuardianUser() });

  test("a request needs the fields the school marks, then joins the list", async ({
    mockApi,
    portalPage,
    portalCertificatesPage,
    signedIn: _signedIn,
  }) => {
    const store = stubCertificates(mockApi);
    await portalPage.goto();
    await portalPage.tab("Certificates").click();
    await expect(portalCertificatesPage.heading).toHaveText("Certificates");

    await portalCertificatesPage.request.click();
    await portalCertificatesPage.choose(BONAFIDE);
    await expect(portalCertificatesPage.field("Passport number")).toBeVisible();

    // Nothing is sent while a required field is blank.
    await portalCertificatesPage.submit.click();
    await expect(portalCertificatesPage.dialog.getByText("This field is required.")).toHaveCount(2);
    expect(mockApi.countCalls("POST", "/my-certificates")).toBe(0);

    await portalCertificatesPage.field("Home address").fill("12 Mall Road, Lahore");
    await portalCertificatesPage.field("Purpose").fill("Passport application");
    await portalCertificatesPage.submit.click();

    await expect(portalCertificatesPage.dialog).toHaveCount(0);
    const row = portalCertificatesPage.row(BONAFIDE);
    await expect(row).toContainText("With the school office");
    await expect(row).toContainText("Passport application");
    expect(store.requests).toEqual([
      {
        student_id: PORTAL_IDS.ayesha,
        template_id: PORTAL_CERTIFICATE_IDS.bonafide,
        purpose: "Passport application",
        manual: { "manual.address": "12 Mall Road, Lahore", "manual.passport": "" },
      },
    ]);
  });

  test("a second request for the same certificate shows the school's reason", async ({
    mockApi,
    portalPage,
    portalCertificatesPage,
    signedIn: _signedIn,
  }) => {
    const store = stubCertificates(mockApi, [buildPortalCertificate()]);
    await portalPage.goto();
    await portalPage.tab("Certificates").click();

    await portalCertificatesPage.request.click();
    await portalCertificatesPage.choose(BONAFIDE);
    await portalCertificatesPage.field("Home address").fill("Lahore");
    await portalCertificatesPage.field("Purpose").fill("Visa");
    await portalCertificatesPage.submit.click();

    await expect(portalCertificatesPage.dialog.getByText(ALREADY_REQUESTED)).toBeVisible();
    expect(store.requests).toHaveLength(0);
  });

  test("a rejected request says why", async ({
    mockApi,
    portalPage,
    portalCertificatesPage,
    signedIn: _signedIn,
  }) => {
    stubCertificates(mockApi, [
      buildPortalCertificate({ status: "rejected", rejection_reason: "Bring the B-form first." }),
    ]);
    await portalPage.goto();
    await portalPage.tab("Certificates").click();

    const row = portalCertificatesPage.row(BONAFIDE);
    await expect(row).toContainText("The school rejected this request: Bring the B-form first.");
    await expect(portalCertificatesPage.cancel(BONAFIDE)).toHaveCount(0);
  });

  test("a request is cancelled once confirmed", async ({
    mockApi,
    portalPage,
    portalCertificatesPage,
    signedIn: _signedIn,
  }) => {
    stubCertificates(mockApi, [buildPortalCertificate()]);
    await portalPage.goto();
    await portalPage.tab("Certificates").click();

    await portalCertificatesPage.cancel(BONAFIDE).click();
    await portalCertificatesPage.confirmCancel.click();

    await expect(portalCertificatesPage.confirmDialog).toHaveCount(0);
    await expect(portalCertificatesPage.row(BONAFIDE)).toContainText("Cancelled");
    await expect(portalCertificatesPage.cancel(BONAFIDE)).toHaveCount(0);
  });

  test("a request the office has sent on can't be cancelled, and the list catches up", async ({
    mockApi,
    portalPage,
    portalCertificatesPage,
    signedIn: _signedIn,
  }) => {
    const request = buildPortalCertificate();
    stubCertificates(mockApi, [request]);
    await portalPage.goto();
    await portalPage.tab("Certificates").click();
    await portalCertificatesPage.cancel(BONAFIDE).click();

    request.status = "pending_approval";
    await portalCertificatesPage.confirmCancel.click();

    await expect(portalCertificatesPage.confirmDialog.getByText(NOT_CANCELLABLE)).toBeVisible();
    await portalCertificatesPage.confirmDialog
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(portalCertificatesPage.row(BONAFIDE)).toContainText("Waiting for approval");
  });

  test("an issued certificate downloads", async ({
    page,
    mockApi,
    portalPage,
    portalCertificatesPage,
    signedIn: _signedIn,
  }) => {
    stubCertificates(mockApi, [buildIssuedPortalCertificate()]);
    const url = portalCertificateUrl(PORTAL_CERTIFICATE_IDS.issued);
    // Storage signs the URL with `Content-Disposition: attachment`, which makes it a download.
    await page.route(url, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/pdf",
        headers: { "content-disposition": 'attachment; filename="certificate.pdf"' },
        body: "%PDF-1.4",
      }),
    );
    await portalPage.goto();
    await portalPage.tab("Certificates").click();

    await expect(portalCertificatesPage.row(CHARACTER)).toContainText(
      "Issued on November 12th, 2026",
    );
    const downloadPromise = page.waitForEvent("download");
    await portalCertificatesPage.download(CHARACTER).click();

    expect((await downloadPromise).url()).toBe(url);
  });

  test("a revoked certificate, and one without its PDF, offer no download", async ({
    mockApi,
    portalPage,
    portalCertificatesPage,
    signedIn: _signedIn,
  }) => {
    stubCertificates(mockApi, [
      buildIssuedPortalCertificate({ is_revoked: true, can_download: false }),
      buildPortalCertificate({ status: "issued" }),
    ]);
    await portalPage.goto();
    await portalPage.tab("Certificates").click();

    await expect(portalCertificatesPage.row(CHARACTER)).toContainText("Revoked");
    await expect(portalCertificatesPage.download(CHARACTER)).toHaveCount(0);
    await expect(portalCertificatesPage.row(BONAFIDE)).toContainText("being prepared");
    await expect(portalCertificatesPage.download(BONAFIDE)).toHaveCount(0);
  });

  test("each child's page lists that child's certificates only", async ({
    mockApi,
    portalPage,
    portalCertificatesPage,
    signedIn: _signedIn,
  }) => {
    stubCertificates(mockApi, [
      buildPortalCertificate(),
      buildIssuedPortalCertificate({ student_id: PORTAL_IDS.bilal, student_name: "Bilal Khan" }),
    ]);
    await portalPage.goto();
    await portalPage.tab("Certificates").click();
    await expect(portalCertificatesPage.row(BONAFIDE)).toBeVisible();
    await expect(portalCertificatesPage.row(CHARACTER)).toHaveCount(0);

    await portalPage.chooseChild("Bilal Khan");

    await expect(portalCertificatesPage.row(CHARACTER)).toBeVisible();
    await expect(portalCertificatesPage.row(BONAFIDE)).toHaveCount(0);
  });

  test("the tab is hidden while the school has certificates off", async ({
    mockApi,
    portalPage,
    signedIn: _signedIn,
  }) => {
    mockApi.use(
      portalModule(new PortalStore({ modules: { ...ALL_PORTAL_MODULES_ON, certificates: false } })),
    );
    await portalPage.goto();

    await expect(portalPage.tab("Leave")).toBeVisible();
    await expect(portalPage.tab("Certificates")).toHaveCount(0);
  });

  test.describe("phone-width layout", () => {
    test.use({ viewport: PHONE });

    test("fits a 390px screen: the list and the request never scroll sideways", async ({
      page,
      mockApi,
      portalPage,
      portalCertificatesPage,
      signedIn: _signedIn,
    }) => {
      const longName = `Certificate of ${"attendance and conduct ".repeat(5)}`.trim();
      stubCertificates(mockApi, [
        buildIssuedPortalCertificate({ template_name: longName }),
        buildPortalCertificate({ status: "rejected", rejection_reason: "x".repeat(200) }),
      ]);
      const overflow = () =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
      await portalPage.goto();
      await portalPage.tab("Certificates").click();

      await expect(portalCertificatesPage.download(longName)).toBeVisible();
      expect(await overflow()).toBeLessThanOrEqual(0);

      await portalCertificatesPage.request.click();
      await portalCertificatesPage.choose(BONAFIDE);
      await expect(portalCertificatesPage.submit).toBeInViewport();
      expect(await overflow()).toBeLessThanOrEqual(0);
    });
  });
});
