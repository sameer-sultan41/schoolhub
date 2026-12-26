import type { PermissionKey } from "@schoolhub/types";

import { LOCALE_COOKIE_NAME } from "@/constants";
import { buildUser, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { dialogOverflow, pageOverflow } from "@/lib/overflow";
import {
  buildCatalogReport,
  buildReportDelivery,
  buildReportSchedule,
  buildSavedReport,
  jobsModule,
  type MockApi,
  reportCatalogModule,
  ReportCatalogState,
  reportSchedulesModule,
  type ReportSchedulesOptions,
  ReportSchedulesState,
  savedReportsModule,
  schoolOrganizationModule,
} from "@/mocks";

/**
 * Saved reports, their schedules, the run history and the page a delivery notice opens, against a
 * stubbed API. When a schedule is due, who it reaches and which rows each person gets are the API's
 * own suites' job (`apps/reporting_analytics`).
 */

const RUNNER: PermissionKey[] = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "school.settings.view",
  "reports.report.run",
  "reports.saved-report.view",
  "reports.saved-report.create",
  "reports.saved-report.update",
  "reports.saved-report.delete",
];
const SCHEDULER: PermissionKey[] = [
  ...RUNNER,
  "reports.report.export",
  "reports.report-schedule.view",
  "reports.report-schedule.create",
  "reports.report-schedule.update",
  "reports.report-schedule.delete",
];
const OVERSEER: PermissionKey[] = [...SCHEDULER, "reports.report-schedule.oversee"];

const NAME = "Monthly collection";
const AYESHA = { id: uuid(), label: "Ayesha Khan" };
const PRINCIPALS = { id: uuid(), label: "Principal" };

function stubReports(mockApi: MockApi, options: Partial<ReportSchedulesOptions> = {}) {
  const permissions = options.permissions ?? SCHEDULER;
  const isModuleOn = options.isModuleOn ?? true;
  const catalog = new ReportCatalogState({
    permissions,
    isModuleOn,
    reports: [
      { definition: buildCatalogReport(), rows: [{ method: "cash", count: 12, total: "1500.00" }] },
    ],
  });
  const state = new ReportSchedulesState({
    permissions,
    staff: [AYESHA],
    roles: [PRINCIPALS],
    ...options,
  });
  mockApi.use(
    schoolOrganizationModule(),
    reportCatalogModule(catalog),
    jobsModule(catalog.jobsOptions()),
    savedReportsModule(state),
    reportSchedulesModule(state),
  );
  return { state, catalog };
}

test.describe("someone who saves and schedules reports", () => {
  test.use({ authUser: buildUser({ permissions: SCHEDULER }) });

  test("saves a report with its filters, shares it and opens it again", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportRunnerPage,
    savedReportsPage,
  }) => {
    const { state } = stubReports(mockApi);
    await reportRunnerPage.goto({ path: `${reportRunnerPage.path}?period=last_month` });
    await page.getByRole("button", { name: "Save report", exact: true }).click();

    const dialog = savedReportsPage.dialog("Save report");
    await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(NAME);
    await savedReportsPage.choose("Who can see it", "One role");
    await expect(dialog.getByText(/They see their own rows, not yours/)).toBeVisible();
    await savedReportsPage.choose("Role", PRINCIPALS.label);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    expect(state.bodies("POST /saved-reports")).toEqual([
      {
        name: NAME,
        report_key: "fees.collection-by-method",
        config: { filters: {}, period: { name: "last_month" } },
        visibility: "role",
        shared_role_id: PRINCIPALS.id,
      },
    ]);

    await savedReportsPage.goto();
    await expect(savedReportsPage.row(NAME)).toContainText("Role: Principal");
    await page.getByRole("link", { name: NAME, exact: true }).click();
    await expect(page).toHaveURL(/period=last_month/);
    await expect(reportRunnerPage.select("Period")).toHaveText("Last month");
  });

  test("copies a shared report, schedules the copy and finds it after a reload", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportSchedulesPage,
    savedReportsPage,
  }) => {
    const shared = buildSavedReport({ is_own: false, owner_name: "Sana", visibility: "tenant" });
    const { state } = stubReports(mockApi, { savedReports: [shared] });
    await savedReportsPage.goto();
    await expect(savedReportsPage.action("Copy", NAME)).toBeVisible();
    await expect(savedReportsPage.action("Schedule", NAME)).toHaveCount(0);

    await savedReportsPage.action("Copy", NAME).click();
    await savedReportsPage
      .confirm(`Copy ${NAME}?`)
      .getByRole("button", { name: "Copy", exact: true })
      .click();
    await page.getByRole("button", { name: "Schedule the copy", exact: true }).click();

    const dialog = savedReportsPage.dialog(`Schedule ${NAME} (2)`);
    await savedReportsPage.choose("How often", "Every month");
    await savedReportsPage.choose("Day of the month", "31");
    await expect(dialog.getByText("In a shorter month it is sent on the last day.")).toBeVisible();
    await dialog.getByLabel("Time at the school (Asia/Karachi)").fill("16:45");
    await savedReportsPage.choose("File", "XLSX");
    await savedReportsPage.addRecipient(AYESHA.label);
    await savedReportsPage.addRecipient(PRINCIPALS.label);
    await dialog.getByRole("button", { name: "Save", exact: true }).dblclick();
    await expect(dialog).toHaveCount(0);

    const copy = state.savedReports.find((report) => report.is_own);
    expect(state.bodies("POST /report-schedules")).toEqual([
      {
        saved_report_id: copy?.id,
        frequency: "monthly",
        run_at: { time: "16:45", day: 31 },
        format: "xlsx",
        recipients: { user_ids: [AYESHA.id], role_ids: [PRINCIPALS.id] },
      },
    ]);

    await reportSchedulesPage.goto();
    const row = reportSchedulesPage.row(`${NAME} (2)`);
    await expect(row).toContainText(/Every month on day 31 at 4:45\sPM/);
    await page.reload();
    await expect(row).toBeVisible();
  });

  test("pauses, resumes, edits and deletes a schedule", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportSchedulesPage,
    savedReportsPage,
  }) => {
    const { state } = stubReports(mockApi, { schedules: [buildReportSchedule()] });
    await reportSchedulesPage.goto();

    await reportSchedulesPage.action("Pause", NAME).click();
    await reportSchedulesPage
      .confirm(`Pause ${NAME}?`)
      .getByRole("button", { name: "Pause", exact: true })
      .click();
    const row = reportSchedulesPage.row(NAME);
    await expect(row).toContainText("Paused by its owner or an administrator.");
    await expect(reportSchedulesPage.action("Resume", NAME)).toBeFocused();

    await reportSchedulesPage.action("Resume", NAME).click();
    await reportSchedulesPage
      .confirm(`Resume ${NAME}?`)
      .getByRole("button", { name: "Resume", exact: true })
      .click();
    await expect(reportSchedulesPage.action("Pause", NAME)).toBeVisible();

    const edit = reportSchedulesPage.action("Edit", NAME);
    await edit.click();
    await page.keyboard.press("Escape");
    await expect(edit).toBeFocused();
    await edit.click();
    await savedReportsPage.choose("How often", "Every day");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(row).toContainText(/Every day at 7:30\sAM/);
    expect(state.bodies("PATCH /report-schedules")).toEqual([{ frequency: "daily" }]);

    await reportSchedulesPage.action("Delete", NAME).click();
    await reportSchedulesPage
      .confirm(`Delete the schedule for ${NAME}?`)
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(page.getByText("No schedules yet")).toBeVisible();
  });

  test("a full school and a scheduled report each say why, and lose nothing", async ({
    mockApi,
    signedIn: _signedIn,
    savedReportsPage,
  }) => {
    const saved = buildSavedReport();
    stubReports(mockApi, {
      savedReports: [saved],
      schedules: [buildReportSchedule({ saved_report_id: saved.id })],
      isLimitReached: true,
    });
    await savedReportsPage.goto();

    await savedReportsPage.action("Schedule", NAME).click();
    const dialog = savedReportsPage.dialog(`Schedule ${NAME}`);
    await savedReportsPage.choose("File", "PDF");
    await savedReportsPage.addRecipient(AYESHA.label);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByText(/as many active report schedules/)).toBeVisible();
    await expect(dialog.getByText(AYESHA.label, { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

    await savedReportsPage.action("Delete", NAME).click();
    const confirm = savedReportsPage.confirm(`Delete ${NAME}?`);
    await confirm.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(confirm.getByText(/Delete the schedule first/)).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(savedReportsPage.row(NAME)).toBeVisible();
  });

  test("a schedule's page lists who was skipped and why", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportSchedulesPage,
  }) => {
    const schedule = buildReportSchedule();
    stubReports(mockApi, {
      schedules: [schedule],
      runs: {
        [schedule.id]: [
          {
            id: uuid(),
            scheduled_for: "2026-12-21T02:30:00Z",
            local_date: "2026-12-21",
            status: "succeeded",
            reason: null,
            deliveries: [
              {
                user_id: AYESHA.id,
                user_name: AYESHA.label,
                status: "delivered",
                reason: null,
                delivered_at: "2026-12-21T02:31:00Z",
              },
              {
                user_id: uuid(),
                user_name: "Bilal Ahmed",
                status: "skipped",
                reason: "no_access",
                delivered_at: null,
              },
            ],
          },
        ],
      },
    });
    await reportSchedulesPage.goto();
    await reportSchedulesPage.schedule(NAME).click();

    await expect(page.getByText("Finished, some were skipped")).toBeVisible();
    await reportSchedulesPage.showRecipients.click();

    // The school's clock, five hours ahead of UTC.
    await expect(reportSchedulesPage.recipient(AYESHA.label)).toContainText(/7:31\sAM/);
    await expect(reportSchedulesPage.recipient("Bilal Ahmed")).toContainText(
      "They may not see this report.",
    );
  });

  test("a delivery without a file opens the report on its own dates", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportRunnerPage,
  }) => {
    const delivery = buildReportDelivery({ file: "none" });
    const { catalog } = stubReports(mockApi, { deliveries: [delivery] });
    await page.goto(`/reports/deliveries/${delivery.id}`);
    await expect(page.getByText(/sent without a file/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Download", exact: true })).toHaveCount(0);

    await page.getByRole("link", { name: "Open the report on screen", exact: true }).click();

    await expect(reportRunnerPage.row("Fee collection by payment method", "Cash")).toContainText(
      "1,500.00",
    );
    expect(catalog.runs.at(-1)?.config).toEqual({
      filters: {},
      period: { name: "custom", start_date: "2026-11-01", end_date: "2026-11-30" },
    });
  });

  test("addresses that name nothing, and a module that is off, each say so", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportSchedulesPage,
    savedReportsPage,
  }) => {
    stubReports(mockApi);
    await page.goto(`/reports/deliveries/${uuid()}`);
    await expect(page.getByText("Scheduled report not found")).toBeVisible();
    await page.goto(`/reports/schedules/${uuid()}`);
    await expect(page.getByText("Schedule not found")).toBeVisible();
    await savedReportsPage.goto({ path: "/reports/saved?owner=nobody&page=x&sort=zzz" });
    await expect(page.getByText("No saved reports yet")).toBeVisible();

    stubReports(mockApi, { isModuleOn: false });
    for (const path of [
      savedReportsPage.path,
      reportSchedulesPage.path,
      `/reports/schedules/${uuid()}`,
      `/reports/deliveries/${uuid()}`,
    ]) {
      await page.goto(path);
      await expect(page.getByText("This is turned off for your school"), path).toBeVisible();
    }
  });
});

test.describe("someone who oversees every schedule", () => {
  test.use({ authUser: buildUser({ permissions: OVERSEER }) });

  test("pauses another person's schedule and cannot resume it", async ({
    mockApi,
    signedIn: _signedIn,
    reportSchedulesPage,
  }) => {
    const theirs = buildReportSchedule({ is_own: false, owner_name: "Sana Malik" });
    stubReports(mockApi, { permissions: OVERSEER, schedules: [theirs] });
    await reportSchedulesPage.goto();
    await expect(reportSchedulesPage.row(NAME)).toContainText("Sana Malik");
    await expect(reportSchedulesPage.action("Edit", NAME)).toHaveCount(0);

    await reportSchedulesPage.action("Pause", NAME).click();
    await reportSchedulesPage
      .confirm(`Pause ${NAME}?`)
      .getByRole("button", { name: "Pause", exact: true })
      .click();

    await expect(reportSchedulesPage.row(NAME)).toContainText("Paused by its owner");
    await expect(reportSchedulesPage.action("Pause", NAME)).toHaveCount(0);
    await expect(reportSchedulesPage.action("Resume", NAME)).toHaveCount(0);
  });
});

test.describe("a teacher, who saves reports but schedules none", () => {
  test.use({ authUser: buildUser({ permissions: RUNNER }) });

  test("has no schedules tab or button, and the page by its address says why", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportSchedulesPage,
    savedReportsPage,
  }) => {
    stubReports(mockApi, { permissions: RUNNER, savedReports: [buildSavedReport()] });
    await savedReportsPage.goto();
    await expect(savedReportsPage.action("Edit", NAME)).toBeVisible();
    await expect(savedReportsPage.action("Schedule", NAME)).toHaveCount(0);
    const tabs = page.getByRole("navigation", { name: "Report sections", exact: true });
    await expect(tabs.getByRole("link")).toHaveText(["All reports", "Saved reports"]);

    await reportSchedulesPage.goto();
    await expect(page.getByText("You don't have access to this")).toBeVisible();
  });
});

test.describe("on a phone", () => {
  test.use({
    authUser: buildUser({ permissions: SCHEDULER }),
    viewport: { width: 390, height: 844 },
  });

  /** A message key shown in place of its text. */
  const RAW_KEY = /\b(?:app|nav|common|errors|reports|reporting)\.[A-Za-z]/;
  const LONG = "Unbroken".repeat(15);

  test("the pages and the schedule form fit a long name", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportSchedulesPage,
    savedReportsPage,
  }) => {
    const schedule = buildReportSchedule({
      saved_report_name: LONG,
      recipient_users: [{ id: uuid(), name: LONG }],
    });
    const delivery = buildReportDelivery({ report_name: LONG });
    stubReports(mockApi, {
      savedReports: [buildSavedReport({ name: LONG })],
      schedules: [schedule],
      deliveries: [delivery],
    });
    for (const path of [
      savedReportsPage.path,
      reportSchedulesPage.path,
      `/reports/schedules/${schedule.id}`,
      `/reports/deliveries/${delivery.id}`,
    ]) {
      await page.goto(path);
      await expect(page.getByText(LONG).first(), path).toBeVisible();
      expect(await pageOverflow(page), path).toBeLessThanOrEqual(0);
    }

    await page.goto(`/reports/schedules/${schedule.id}`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(LONG).last()).toBeVisible();
    expect(await dialogOverflow(dialog)).toBeLessThanOrEqual(0);
  });

  test("in Urdu every page reads right to left, is translated and fits", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportSchedulesPage,
    savedReportsPage,
  }) => {
    const schedule = buildReportSchedule({
      is_active: false,
      paused_reason: "owner_lost_access",
      next_run_at: null,
      last_run_at: "2026-12-21T02:30:00Z",
      last_run_status: "failed",
    });
    const delivery = buildReportDelivery({ file: "access_changed" });
    stubReports(mockApi, {
      savedReports: [buildSavedReport({ visibility: "tenant" })],
      schedules: [schedule],
      deliveries: [delivery],
    });
    await page
      .context()
      .addCookies([{ name: LOCALE_COOKIE_NAME, value: "ur", url: env.DASHBOARD_URL }]);

    for (const path of [
      savedReportsPage.path,
      reportSchedulesPage.path,
      `/reports/schedules/${schedule.id}`,
      `/reports/deliveries/${delivery.id}`,
    ]) {
      await page.goto(path);
      await expect(page.getByText(NAME).first(), path).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      const body = page.locator("body");
      await expect(body, path).not.toContainText(RAW_KEY, { useInnerText: true });
      for (const text of ["owner_lost_access", "access_changed", "Fee collection", "Paused"]) {
        await expect(body, path).not.toContainText(text, { useInnerText: true });
      }
      expect(await pageOverflow(page), `${path} is wider than the phone`).toBeLessThanOrEqual(0);
    }
  });
});
