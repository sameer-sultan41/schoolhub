import type { PermissionKey } from "@schoolhub/types";

import { LOCALE_COOKIE_NAME } from "@/constants";
import { buildUser, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { pageOverflow } from "@/lib/overflow";
import {
  buildCatalogReport,
  type CatalogReportStub,
  jobsModule,
  type MockApi,
  REPORT_EXPORT_GLOB,
  reportCatalogModule,
  type ReportCatalogOptions,
  ReportCatalogState,
  schoolOrganizationModule,
} from "@/mocks";

/**
 * The report catalog and the report runner against a stubbed API: the list, a run, a comparison, an
 * export through its job, and each refusal. Which rows a filter leaves and which dates a period
 * means are the API's own suites' job (`core/reports`, `apps/reporting_analytics`).
 */

const RUNNER: PermissionKey[] = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "school.settings.view",
  "reports.report.run",
];
const EXPORTER: PermissionKey[] = [...RUNNER, "reports.report.export"];

const METHOD_REPORT = "Fee collection by payment method";
const EXAM = { id: uuid(), label: "Midterm 2026" };

const byMethod: CatalogReportStub = {
  definition: buildCatalogReport(),
  rows: [
    { method: "cash", count: 12, total: "1500.00" },
    { method: "bank_transfer", count: 3, total: "900.50" },
  ],
  earlierRows: [{ method: "cash", count: 10, total: "1000.00" }],
};
const grades: CatalogReportStub = {
  definition: buildCatalogReport({
    key: "exams.grade-distribution",
    title: "Grade distribution",
    description: "How many students got each grade in one exam.",
    period: "none",
    filters: [
      {
        name: "exam",
        kind: "reference",
        required: true,
        choices: [],
        minimum: null,
        maximum: null,
        decimal_places: null,
      },
    ],
    columns: [
      { key: "grade", kind: "text" },
      { key: "students", kind: "integer" },
    ],
    chart: { kind: "bar", x: "grade", series: ["students"] },
    compare_on: null,
  }),
  rows: [{ grade: "A", students: 7 }],
  options: { exam: [EXAM, { id: uuid(), label: "Final 2026" }] },
};

function stubCatalog(mockApi: MockApi, options: Partial<ReportCatalogOptions> = {}) {
  const state = new ReportCatalogState({
    permissions: EXPORTER,
    reports: [byMethod, grades],
    ...options,
  });
  mockApi.use(
    schoolOrganizationModule(),
    reportCatalogModule(state),
    jobsModule(state.jobsOptions()),
  );
  return state;
}

test.describe("someone who may run and export reports", () => {
  test.use({ authUser: buildUser({ permissions: EXPORTER }) });

  test("finds a report, chooses its exam and reads it", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportCatalogPage,
    reportRunnerPage,
  }) => {
    const state = stubCatalog(mockApi);
    await reportCatalogPage.goto();
    await expect(reportCatalogPage.area("Fees and finance")).toContainText(METHOD_REPORT);

    await reportCatalogPage.search.fill("grade");
    await expect(reportCatalogPage.report(METHOD_REPORT)).toHaveCount(0);
    await reportCatalogPage.report("Grade distribution").click();

    await expect(page.getByText("Set Exam, and the report runs.")).toBeVisible();
    expect(state.runs).toEqual([]);
    const exam = reportRunnerPage.referenceFilter("Exam (required)");
    await exam.click();
    await page.keyboard.press("Escape");
    await expect(exam).toBeFocused();

    await exam.click();
    await reportRunnerPage.referenceSearch("Exam (required)").fill("mid");
    await expect(reportRunnerPage.referenceOption("Final 2026")).toHaveCount(0);
    await reportRunnerPage.referenceOption(EXAM.label).click();

    await expect(reportRunnerPage.row("Grade distribution", "A")).toContainText("7");
    await expect(reportRunnerPage.chart("Grade distribution")).toBeVisible();
    expect(state.runs).toEqual([
      { report: "exams.grade-distribution", config: { filters: { exam: EXAM.id } } },
    ]);

    await page.reload();
    await expect(page.getByText(EXAM.label, { exact: true })).toBeVisible();
    await expect(reportRunnerPage.row("Grade distribution", "A")).toBeVisible();
  });

  test("a link to an exam that is gone says so under the exam, and another one runs", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportRunnerPage,
  }) => {
    const gone = uuid();
    const state = stubCatalog(mockApi);
    await reportRunnerPage.goto({ path: `/reports/exams.grade-distribution?f_exam=${gone}` });

    await expect(page.getByText("The report hasn't run")).toBeVisible();
    const exam = page.getByRole("button", { name: "Change: Exam (required)", exact: true });
    await expect(exam).toHaveAccessibleDescription("This choice is not available.");
    await expect(page.getByRole("button", { name: "Run again", exact: true })).toBeEnabled();
    expect(state.runs).toEqual([
      { report: "exams.grade-distribution", config: { filters: { exam: gone } } },
    ]);

    await exam.click();
    await reportRunnerPage.referenceOption(EXAM.label).click();

    await expect(reportRunnerPage.row("Grade distribution", "A")).toContainText("7");
    await expect(page.getByText("This choice is not available.")).toHaveCount(0);
  });

  test("compares with the previous period in the chart and the table", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportRunnerPage,
  }) => {
    const state = stubCatalog(mockApi);
    await reportRunnerPage.goto();
    await expect(reportRunnerPage.row(METHOD_REPORT, "Cash")).toContainText("1,500.00");

    await reportRunnerPage.choose("Compare with", "Previous period");

    await expect(reportRunnerPage.row(METHOD_REPORT, "Cash")).toContainText("1,000.00");
    await expect(
      page.getByRole("columnheader", { name: "Total (earlier period)", exact: true }),
    ).toBeVisible();
    await expect(reportRunnerPage.chart(METHOD_REPORT)).toHaveAccessibleName(/November 1st, 2026/);
    await expect(page).toHaveURL(/compare=previous_period/);
    expect(state.runs.at(-1)?.config).toEqual({
      filters: {},
      period: { name: "this_month" },
      compare: "previous_period",
    });
  });

  test("goes back to the list by the tab bar and by the browser", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportCatalogPage,
    reportRunnerPage,
  }) => {
    stubCatalog(mockApi);
    await reportCatalogPage.goto({ path: "/reports?search=method" });
    await reportCatalogPage.report(METHOD_REPORT).click();
    await expect(reportRunnerPage.row(METHOD_REPORT, "Cash")).toBeVisible();

    await page.goBack();
    await expect(reportCatalogPage.search).toHaveValue("method");
    await expect(reportCatalogPage.report("Grade distribution")).toHaveCount(0);

    await page.goForward();
    await page
      .getByRole("navigation", { name: "Report sections", exact: true })
      .getByRole("link", { name: "All reports", exact: true })
      .click();
    await expect(reportCatalogPage.report("Grade distribution")).toBeVisible();
  });

  test("exports a report and downloads the job's file", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportRunnerPage,
  }) => {
    const state = stubCatalog(mockApi);
    await page.route(REPORT_EXPORT_GLOB, (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/csv",
        headers: { "content-disposition": 'attachment; filename="report.csv"' },
        body: "Payment method\n",
      }),
    );
    await reportRunnerPage.goto({ path: `${reportRunnerPage.path}?period=last_month` });
    await expect(reportRunnerPage.row(METHOD_REPORT, "Cash")).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await reportRunnerPage.exportButton("CSV").click();
    const download = await downloadPromise;

    expect(state.exports).toEqual([
      {
        report: "fees.collection-by-method",
        body: { filters: {}, period: { name: "last_month" }, format: "csv" },
        key: expect.stringMatching(/.+/),
      },
    ]);
    expect(Object.values(state.files)).toEqual([download.url()]);
  });

  test("a refused export says why, once", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportRunnerPage,
  }) => {
    const state = stubCatalog(mockApi, { isExportLimitReached: true });
    await reportRunnerPage.goto();

    await reportRunnerPage.exportButton("PDF").click();

    await expect(page.getByText(/Too many exports are being made/)).toBeVisible();
    await expect(reportRunnerPage.exportButton("PDF")).toBeEnabled();
    expect(state.exports).toHaveLength(1);
  });

  test("a cut-off list has no chart and points at the export", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportRunnerPage,
  }) => {
    stubCatalog(mockApi, { reports: [{ ...byMethod, truncated: true }] });
    await reportRunnerPage.goto();

    await expect(page.getByText("The list is cut off at 1,000 rows")).toBeVisible();
    await expect(page.getByText(/Export the report to get every row/)).toBeVisible();
    await expect(reportRunnerPage.chart(METHOD_REPORT)).toHaveCount(0);
  });

  test("an unknown report and a module that is off each say so", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportCatalogPage,
    reportRunnerPage,
  }) => {
    stubCatalog(mockApi);
    await reportRunnerPage.goto({ path: "/reports/no.such-report" });
    await expect(page.getByText("Report not found")).toBeVisible();

    stubCatalog(mockApi, { isModuleOn: false });
    for (const path of [reportCatalogPage.path, reportRunnerPage.path]) {
      await page.goto(path);
      await expect(page.getByText("This is turned off for your school"), path).toBeVisible();
    }
  });
});

test.describe("someone who may run reports but not export them", () => {
  test.use({ authUser: buildUser({ permissions: RUNNER }) });

  test("reads a report and is offered no export", async ({
    mockApi,
    signedIn: _signedIn,
    reportRunnerPage,
  }) => {
    const definition = buildCatalogReport({ can_export: false });
    stubCatalog(mockApi, { permissions: RUNNER, reports: [{ ...byMethod, definition }] });
    await reportRunnerPage.goto();

    await expect(reportRunnerPage.row(METHOD_REPORT, "Cash")).toBeVisible();
    await expect(reportRunnerPage.exportButton("CSV")).toHaveCount(0);
  });
});

test.describe("a role without the reports key", () => {
  test.use({ authUser: buildUser({ permissions: SCHOOL_ADMIN_PERMISSIONS }) });

  test("has no menu entry, and each page by its address says why", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    dashboardPage,
    reportCatalogPage,
    reportRunnerPage,
  }) => {
    stubCatalog(mockApi, { permissions: SCHOOL_ADMIN_PERMISSIONS });
    for (const path of [reportCatalogPage.path, reportRunnerPage.path]) {
      await page.goto(path);
      await expect(page.getByText("You don't have access to this"), path).toBeVisible();
    }
    await expect(dashboardPage.desktopSidebar).toBeVisible();
    await expect(dashboardPage.navGroup("Reports")).toHaveCount(0);
  });
});

test.describe("on a phone", () => {
  test.use({
    authUser: buildUser({ permissions: EXPORTER }),
    viewport: { width: 390, height: 844 },
  });

  /** A message key shown in place of its text. */
  const RAW_KEY = /\b(?:app|nav|common|errors|reports|reporting)\.[A-Za-z]/;
  /** "Cash", from `messages/ur.json`; escaped, as an editor reorders right-to-left text. */
  const URDU_CASH = "\u0646\u0642\u062F";

  test("the list and a wide comparison fit, whatever the text", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportCatalogPage,
    reportRunnerPage,
  }) => {
    const long = "Unbroken".repeat(15);
    const urdu = "\u062C\u0645\u0627\u0639\u062A";
    const definition = buildCatalogReport({
      key: "attendance.class-summary",
      columns: [
        { key: "class_name", kind: "text" },
        { key: "present_days", kind: "integer" },
        { key: "absent_days", kind: "integer" },
      ],
      chart: { kind: "bar", x: "class_name", series: ["present_days"] },
      compare_on: "class_name",
    });
    const rows = [long, urdu, "Grade \u{1F4DA}"].map((class_name, index) => ({
      class_name,
      present_days: 100 + index,
      absent_days: index,
    }));
    stubCatalog(mockApi, {
      reports: [
        { definition, rows, earlierRows: rows },
        {
          ...byMethod,
          // A report newer than this build is listed by its server title.
          definition: buildCatalogReport({ key: "fees.newer" as never, title: long }),
        },
      ],
    });

    await reportCatalogPage.goto();
    await expect(reportCatalogPage.report(long)).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

    await reportRunnerPage.goto({
      path: "/reports/attendance.class-summary?compare=previous_year",
    });
    for (const { class_name } of rows) {
      await expect(page.getByRole("cell", { name: class_name, exact: true })).toBeVisible();
    }
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });

  test("in Urdu both pages read right to left, are translated and fit", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportCatalogPage,
    reportRunnerPage,
  }) => {
    stubCatalog(mockApi);
    await page
      .context()
      .addCookies([{ name: LOCALE_COOKIE_NAME, value: "ur", url: env.DASHBOARD_URL }]);

    const pages = [
      {
        path: reportCatalogPage.path,
        loaded: page.locator('a[href="/reports/exams.grade-distribution"]'),
      },
      {
        path: `${reportRunnerPage.path}?compare=previous_period`,
        loaded: page.getByRole("cell", { name: URDU_CASH, exact: true }),
      },
    ];
    for (const { path, loaded } of pages) {
      await page.goto(path);
      await expect(loaded).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      const body = page.locator("body");
      await expect(body, path).not.toContainText(RAW_KEY, { useInnerText: true });
      // No English title and no raw enum value.
      for (const text of [METHOD_REPORT, "bank_transfer"]) {
        await expect(body, path).not.toContainText(text, { useInnerText: true });
      }
      expect(await pageOverflow(page), `${path} is wider than the phone`).toBeLessThanOrEqual(0);
    }
  });
});
