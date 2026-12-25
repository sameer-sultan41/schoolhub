import { expect, test } from "@/fixtures";
import { buildRole, buildUser, HR_REPORTS_PERMISSIONS, ORG_IDS, uuid } from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import {
  buildCampus,
  type HrAnomaliesRecord,
  type HrReportRowRecord,
  type HrReportsOptions,
  hrReportsModule,
  HrReportsState,
  jobsModule,
  type MockApi,
  REPORT_EXPORT_GLOB,
  schoolOrganizationModule,
  staffModule,
} from "@/mocks";

/**
 * HR reports and loss of pay (hr-leave PR G) against a stubbed API: HR opens a linked leave
 * register, exports it through the job and downloads the file; asks for the AI summary, which is
 * labelled read-only and disappears when the school has it off; reads the advisory anomaly
 * evidence, which disappears when the detector is off; and reads loss of pay for a range and a
 * campus. The stub (`hrReportsModule`) returns the rows it was seeded with: whether the server
 * narrows and scopes them is the backend tests' (`apps/hr_leave/reports/tests`).
 */

const REGISTER_LINK = "/hr/reports/leave-register?from=2026-11-01&to=2026-11-30";
const EXPORT_PATH = /\/hr-reports\/leave-register:export$/;
const LOP_PATH = /\/lop-summary$/;

const mainCampus = buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" });
const northCampus = buildCampus({
  id: ORG_IDS.northCampus,
  name: "North Campus",
  is_primary: false,
});

const hr = buildUser({
  id: uuid(),
  roles: [buildRole({ slug: "hr_staff", name: "HR" })],
  permissions: HR_REPORTS_PERMISSIONS,
});

const HINA = { id: uuid(), number: "EMP-0042", name: "Hina Aslam" };

const registerRow: HrReportRowRecord = {
  kind: "leave-register",
  staff_id: HINA.id,
  employee_number: HINA.number,
  staff_name: HINA.name,
  department_name: "Science",
  designation_name: "Teacher",
  leave_request_id: uuid(),
  leave_type_id: uuid(),
  leave_type_name: "Annual",
  is_paid: true,
  start_date: "2026-11-10",
  end_date: "2026-11-11",
  day_part: "full",
  days_count: "2.0",
  status: "approved",
  submitted_at: "2026-11-01T09:00:00Z",
  decided_at: "2026-11-02T09:00:00Z",
  approvals: [],
};

/** `anomalies.SICK_TYPES_UNSET`: the reason the server gives when no sick leave types are set. */
const SICK_TYPES_UNSET =
  "No sick leave types are set (anomaly_rules.sick_leave_type_ids), so this rule is off.";

const anomalies: HrAnomaliesRecord = {
  as_of: "2026-11-30",
  window_start: "2026-06-03",
  window_days: 180,
  rules: [
    { rule: "adjacent_weekend_sick", enabled: true, reason: null },
    { rule: "pre_holiday_cluster", enabled: true, reason: null },
    { rule: "lateness_outlier", enabled: true, reason: null },
  ],
  anomalies: [
    {
      staff_id: HINA.id,
      staff_name: HINA.name,
      employee_number: HINA.number,
      rule: "adjacent_weekend_sick",
      evidence: {
        sick_days: 5,
        adjacent_days: 4,
        share: 0.8,
        dates: ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"],
      },
    },
  ],
};

const SUMMARY = "Leave rose in November, mostly annual leave in Science.";

function stubReports(mockApi: MockApi, options: Partial<HrReportsOptions> = {}) {
  const state = new HrReportsState({
    permissions: HR_REPORTS_PERMISSIONS,
    rows: { "leave-register": [registerRow] },
    anomalies,
    summary: {
      summary: SUMMARY,
      facts: { period_start: "2026-12-01", request_count: "1" },
      model: "e2e-model",
      prompt_version: "hr-report-summary@1",
      ai_request_id: uuid(),
      ai_generated: true,
    },
    ...options,
  });
  mockApi.use(
    schoolOrganizationModule({ campuses: [mainCampus, northCampus] }),
    staffModule(),
    hrReportsModule(state),
    jobsModule(state.jobsOptions()),
  );
  return state;
}

test.describe("HR reading the reports", () => {
  test.use({ authUser: hr });

  test("exports the linked register through the job and downloads the file", async ({
    page,
    mockApi,
    hrReportsPage,
    signedIn: _signedIn,
  }) => {
    const state = stubReports(mockApi);
    await page.route(REPORT_EXPORT_GLOB, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers: { "content-disposition": 'attachment; filename="leave-register.xlsx"' },
        body: "PK",
      }),
    );

    await hrReportsPage.goto({ path: REGISTER_LINK });
    await expect(hrReportsPage.table("Leave register")).toContainText(HINA.name);
    expect(state.runs[0]?.params).toMatchObject({
      start_date: "2026-11-01",
      end_date: "2026-11-30",
    });

    const exportRequest = page.waitForRequest((r) => isApiCall(r, "POST", EXPORT_PATH));
    const downloadPromise = page.waitForEvent("download");
    await hrReportsPage.exportButton("XLSX").click();

    expect((await exportRequest).postDataJSON()).toMatchObject({
      start_date: "2026-11-01",
      end_date: "2026-11-30",
      format: "xlsx",
    });
    const download = await downloadPromise;
    expect(download.url()).toBe(state.files[0]?.downloadUrl);
    expect(mockApi.countCalls("GET", "/jobs/:jobId")).toBeGreaterThanOrEqual(2);
  });

  test("shows the AI summary labelled read-only", async ({
    page,
    mockApi,
    hrReportsPage,
    signedIn: _signedIn,
  }) => {
    const state = stubReports(mockApi, { budgetWarning: true });

    await hrReportsPage.goto({ path: REGISTER_LINK });
    await hrReportsPage.summarize.click();

    await expect(page.getByText(SUMMARY)).toBeVisible();
    await expect(page.getByText("AI-generated, read-only")).toBeVisible();
    await expect(
      page.getByText("The school is close to its AI usage limit for this month."),
    ).toBeVisible();
    expect(state.summaries).toEqual([expect.objectContaining({ kind: "leave-register" })]);
  });

  test("hides the summary panel when the school has AI summaries off", async ({
    mockApi,
    hrReportsPage,
    signedIn: _signedIn,
  }) => {
    stubReports(mockApi, { summary: null });

    await hrReportsPage.goto({ path: REGISTER_LINK });
    await expect(hrReportsPage.summaryTitle).toBeVisible();
    await hrReportsPage.summarize.click();

    await expect(hrReportsPage.summaryTitle).toHaveCount(0);
    await expect(hrReportsPage.summarize).toHaveCount(0);
    await expect(hrReportsPage.table("Leave register")).toContainText(HINA.name);
  });

  test("renders anomaly evidence as advisory", async ({
    page,
    mockApi,
    hrReportsPage,
    signedIn: _signedIn,
  }) => {
    stubReports(mockApi);

    await hrReportsPage.goto({ path: REGISTER_LINK });

    await expect(page.getByText("Hina Aslam (EMP-0042): Sick days next to weekends")).toBeVisible();
    await expect(page.getByText("4 of 5 sick days were next to a weekend (80%).")).toBeVisible();
    await expect(page.getByText("Advisory", { exact: true })).toBeVisible();
    await expect(page.getByText(/^Not checked:/)).toHaveCount(0);
  });

  test("names the rule that did not run", async ({
    page,
    mockApi,
    hrReportsPage,
    signedIn: _signedIn,
  }) => {
    // The weekend rule is the one the server can switch off: no sick leave types set.
    stubReports(mockApi, {
      anomalies: {
        ...anomalies,
        rules: [
          { rule: "adjacent_weekend_sick", enabled: false, reason: SICK_TYPES_UNSET },
          { rule: "pre_holiday_cluster", enabled: true, reason: null },
          { rule: "lateness_outlier", enabled: true, reason: null },
        ],
        anomalies: [],
      },
    });

    await hrReportsPage.goto({ path: REGISTER_LINK });

    await expect(page.getByText("Not checked: Sick days next to weekends.")).toBeVisible();
  });

  test("hides the anomalies panel when the detector is off", async ({
    mockApi,
    hrReportsPage,
    signedIn: _signedIn,
  }) => {
    stubReports(mockApi, { anomalies: null });

    await hrReportsPage.goto({ path: REGISTER_LINK });

    await expect(hrReportsPage.table("Leave register")).toContainText(HINA.name);
    await expect(hrReportsPage.anomaliesTitle).toHaveCount(0);
    expect(mockApi.countCalls("GET", "/hr-anomalies")).toBeGreaterThanOrEqual(1);
  });
});

test.describe("HR reading loss of pay", () => {
  test.use({ authUser: hr });

  test("reads unpaid days for a range, then narrows them to a campus", async ({
    page,
    mockApi,
    hrLopPage,
    signedIn: _signedIn,
  }) => {
    stubReports(mockApi, {
      lop: [
        {
          staff_id: HINA.id,
          employee_number: HINA.number,
          full_name: HINA.name,
          unpaid_days: "3.5",
          request_ids: [uuid()],
        },
      ],
    });

    await hrLopPage.goto({ path: "/hr/lop?from=2026-11-01&to=2026-11-30" });
    await expect(hrLopPage.table).toContainText(HINA.name);
    await expect(hrLopPage.table).toContainText("3.5");

    const narrowed = page.waitForRequest(
      (r) => isApiCall(r, "GET", LOP_PATH) && new URL(r.url()).searchParams.has("campus"),
    );
    await hrLopPage.chooseCampus("North Campus");

    const params = new URL((await narrowed).url()).searchParams;
    expect(Object.fromEntries(params)).toEqual({
      start_date: "2026-11-01",
      end_date: "2026-11-30",
      campus: ORG_IDS.northCampus,
    });
    await expect(page).toHaveURL(new RegExp(`campus=${ORG_IDS.northCampus}`));
  });
});
