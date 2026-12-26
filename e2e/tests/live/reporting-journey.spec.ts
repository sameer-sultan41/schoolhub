import type { ApiSchemas } from "@schoolhub/api-client";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { accountantSession } from "@/lib/live-fees";
import { billedInvoice, SETUP_MARGIN_MS } from "@/lib/live-fees-scope";
import { LIVE_JOB_TIMEOUT_MS } from "@/lib/live-jobs";
import { E2E_SCHOOL_ADMIN_NAME } from "@/lib/seed-constants";

/**
 * Live lane: requires the real stack, seeded (`seed_e2e_data`; see
 * `tests/live/tenant-isolation.spec.ts`'s header for the run command).
 *
 * reporting-analytics.md §7 as the school's owner meets it: run a report for one class, save it,
 * share it with all staff and schedule it. What only this lane proves: that the filters the screen
 * sends are ones the server runs, that a colleague cannot open the saved report until it is
 * shared, and that the schedule the form builds is accepted and given a next delivery. A run-unique
 * class with one billed student gives the report exactly one row, whatever else the school is owed.
 *
 * Auth budget (`AuthEndpointThrottle`, e2e/AGENTS.md): two logins. One is the browser's, with no
 * refresh, since every screen is reached by a click. The other is the seeded accountant's over the
 * API, once per worker: it bills the student and is the colleague.
 *
 * The generation job is awaited before the browser opens, so the test's budget is that plus the
 * setup margin, as in `fees-counter-journey.spec.ts`.
 */
test.use({ storageState: { cookies: [], origins: [] } });

const REPORT = "Outstanding fees and aging";

test.describe("reporting journey (real API)", () => {
  test("a report is run, saved, shared with a colleague and scheduled", async ({
    page,
    loginPage,
    dashboardPage,
    reportCatalogPage,
    reportRunnerPage,
    savedReportsPage,
    reportSchedulesPage,
    liveApiClient,
    savedReportName: name,
  }) => {
    test.setTimeout(LIVE_JOB_TIMEOUT_MS + SETUP_MARGIN_MS);
    const colleague = await accountantSession();
    const { scope } = await billedInvoice(liveApiClient, colleague);
    const sections = page.getByRole("navigation", { name: "Report sections", exact: true });

    // --- 1. Run it for one class. ---
    await loginPage.goto();
    await loginPage.signIn({
      identifier: env.LIVE_ADMIN_IDENTIFIER,
      password: env.LIVE_ADMIN_PASSWORD,
    });
    await expect(page).toHaveURL("/dashboard");
    await expect(dashboardPage.heading).toBeVisible();
    await dashboardPage.navGroup("Reports").click();
    await dashboardPage.navLink("All reports").click();
    await reportCatalogPage.report(REPORT).click();
    await reportRunnerPage.referenceFilter("Class").click();
    await reportRunnerPage.referenceSearch("Class").fill(scope.className);
    await reportRunnerPage.referenceOption(scope.className).click();
    await expect(page).toHaveURL(/[?&]f_class=/);
    await expect(reportRunnerPage.row(REPORT, scope.admissionNumber)).toBeVisible();
    await expect(page.getByText("1 row", { exact: true })).toBeVisible();

    // --- 2. Save it: only its owner can open it. ---
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    const save = savedReportsPage.dialog("Save report");
    await save.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    await save.getByRole("button", { name: "Save", exact: true }).click();
    await expect(save).toHaveCount(0);
    const saved = (
      await liveApiClient.get<ApiSchemas["SavedReport"][]>("/saved-reports", {
        query: { search: name },
      })
    ).data.find((report) => report.name === name);
    if (!saved) throw new Error("the report was not saved");
    expect(Object.keys(saved.config.filters ?? {})).toEqual(["class"]);
    const path = `/saved-reports/${saved.id}`;
    await expect(colleague.get(path)).rejects.toMatchObject({ status: 404, code: "not_found" });

    // --- 3. Share it. ---
    await sections.getByRole("link", { name: "Saved reports", exact: true }).click();
    await savedReportsPage.search.fill(name);
    await savedReportsPage.action("Edit", name).click();
    await savedReportsPage.choose("Who can see it", "All staff");
    const edit = savedReportsPage.dialog("Edit saved report");
    await edit.getByRole("button", { name: "Save", exact: true }).click();
    await expect(savedReportsPage.row(name)).toContainText("All staff");
    const shared = (await colleague.get<ApiSchemas["SavedReport"]>(path)).data;
    expect(shared).toMatchObject({ name, is_own: false, visibility: "tenant" });

    // --- 4. Schedule it. ---
    await savedReportsPage.action("Schedule", name).click();
    const dialog = savedReportsPage.dialog(`Schedule ${name}`);
    await savedReportsPage.choose("How often", "Every day");
    await savedReportsPage.choose("File", "PDF");
    await savedReportsPage.addRecipient(E2E_SCHOOL_ADMIN_NAME);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await sections.getByRole("link", { name: "Schedules", exact: true }).click();
    await reportSchedulesPage.search.fill(name);
    await expect(reportSchedulesPage.row(name)).toContainText(/Every day at 7:30\sAM/);
    const schedules = await liveApiClient.get<ApiSchemas["ReportSchedule"][]>("/report-schedules", {
      query: { saved_report_id: saved.id },
    });
    const [schedule] = schedules.data;
    expect(schedule).toMatchObject({
      is_active: true,
      recipient_users: [{ name: E2E_SCHOOL_ADMIN_NAME }],
    });
    expect(schedule?.next_run_at).toEqual(expect.any(String));

    // --- 5. Stop it. ---
    await reportSchedulesPage.action("Delete", name).click();
    await reportSchedulesPage
      .confirm(`Delete the schedule for ${name}?`)
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(reportSchedulesPage.row(name)).toHaveCount(0);
  });
});
