import type { PermissionKey } from "@schoolhub/types";
import { expect, test } from "@/fixtures";
import { buildRole, buildUser, ORG_IDS, uuid } from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import {
  buildCampus,
  buildIssuanceReportRow,
  buildRevocationReportRow,
  certificateReportsModule,
  CertificateReportsState,
  jobsModule,
  type MockApi,
  schoolOrganizationModule,
  serveExportFile,
} from "@/mocks";

/**
 * Certificate reports against a stubbed API: a linked report runs and exports, an export outlives
 * a change of tab, and a school owner gets the revocations alone. Whether the server agrees is
 * the Django suite's job (`apps/certificates_documents/reports/tests`).
 */

const REPORTER_PERMISSIONS: PermissionKey[] = ["certificates.certificate.export"];
/** The seeded `school_owner`'s keys that open something here: `REVOCATION_VIEWERS`
 * (`certificates_documents/permissions.py`) and `ALL_STAFF` (`school_organization/permissions.py`). */
const OWNER_PERMISSIONS: PermissionKey[] = ["certificates.revocation.view", "school.settings.view"];

const EXPORT_PATH = /\/certificate-reports\/issuance:export$/;
const ISSUANCE_LINK = "/certificates/reports/issuance?from=2026-12-01&to=2026-12-20";
const SERIAL = "CHR/2026-27/00001";
const REASON = "Printed with the wrong class.";

const reporter = buildUser({ id: uuid(), permissions: REPORTER_PERMISSIONS });
const owner = buildUser({
  id: uuid(),
  roles: [buildRole({ slug: "school_owner", name: "School Owner" })],
  permissions: OWNER_PERMISSIONS,
});

function stubReports(mockApi: MockApi, permissions: PermissionKey[]) {
  const state = new CertificateReportsState({
    permissions,
    rows: {
      issuance: [buildIssuanceReportRow({ serial_number: SERIAL })],
      revocations: [buildRevocationReportRow({ reason: REASON })],
    },
  });
  mockApi.use(
    schoolOrganizationModule({
      campuses: [buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" })],
    }),
    certificateReportsModule(state),
    jobsModule(state.jobsOptions()),
  );
  return state;
}

test.describe("for the office", () => {
  test.use({ authUser: reporter });

  test("a linked report runs, and exports the same range to a file", async ({
    page,
    mockApi,
    certificateReportsPage,
    signedIn: _signedIn,
  }) => {
    const state = stubReports(mockApi, REPORTER_PERMISSIONS);
    await serveExportFile(page, "certificates-issuance.xlsx");
    const range = { start_date: "2026-12-01", end_date: "2026-12-20" };

    await certificateReportsPage.goto({ path: ISSUANCE_LINK });
    await expect(certificateReportsPage.table("Issued certificates")).toContainText(SERIAL);
    expect(state.runs[0]).toEqual({ kind: "issuance", params: range });

    const sent = page.waitForRequest((request) => isApiCall(request, "POST", EXPORT_PATH));
    const download = page.waitForEvent("download");
    await certificateReportsPage.exportButton("XLSX").click();

    expect((await sent).postDataJSON()).toEqual({ ...range, format: "xlsx" });
    expect((await download).suggestedFilename()).toBe("certificates-issuance.xlsx");
    expect(state.downloads).toEqual(["issuance"]);
  });

  test("an export still downloads after a change of report", async ({
    page,
    mockApi,
    certificateReportsPage,
    signedIn: _signedIn,
  }) => {
    const state = stubReports(mockApi, REPORTER_PERMISSIONS);
    await serveExportFile(page, "issued-by-the-server.xlsx");
    await certificateReportsPage.goto({ path: ISSUANCE_LINK });
    await expect(certificateReportsPage.table("Issued certificates")).toBeVisible();

    const download = page.waitForEvent("download");
    await certificateReportsPage.exportButton("XLSX").click();
    await certificateReportsPage.kindTabs.filter({ hasText: "Template usage" }).click();
    await expect(page).toHaveURL(/\/certificates\/reports\/template-usage/);

    // The server names the file, not the dashboard.
    expect((await download).suggestedFilename()).toBe("issued-by-the-server.xlsx");
    expect(state.downloads).toEqual(["issuance"]);
  });
});

test.describe("for a school owner", () => {
  test.use({ authUser: owner });

  test("opens on revocations and asks for nothing else in the module", async ({
    mockApi,
    certificateReportsPage,
    signedIn: _signedIn,
  }) => {
    const state = stubReports(mockApi, OWNER_PERMISSIONS);
    await certificateReportsPage.goto();
    await expect(certificateReportsPage.kindTabs).toHaveText(["Revoked certificates"]);
    await expect(certificateReportsPage.sectionLinks).toHaveText(["Reports", "Settings"]);

    await certificateReportsPage.run.click();

    await expect(certificateReportsPage.table("Revoked certificates")).toContainText(REASON);
    expect(state.runs.map(({ kind }) => kind)).toEqual(["revocations"]);
    const asked = mockApi.calls.filter(({ path }) => /certificate|document/.test(path));
    expect(asked.map(({ path }) => path)).toEqual(["/certificate-reports/revocations"]);
  });
});

test.describe("phone-width layout", () => {
  test.use({ viewport: { width: 390, height: 844 }, authUser: reporter });

  test("fits a 390px screen: a report never scrolls sideways", async ({
    page,
    mockApi,
    certificateReportsPage,
    signedIn: _signedIn,
  }) => {
    stubReports(mockApi, REPORTER_PERMISSIONS);
    await certificateReportsPage.goto({ path: ISSUANCE_LINK });
    await expect(certificateReportsPage.table("Issued certificates")).toBeVisible();
    await expect(certificateReportsPage.run).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
