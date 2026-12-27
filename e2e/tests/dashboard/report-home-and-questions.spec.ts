import type { PermissionKey } from "@schoolhub/types";

import { LOCALE_COOKIE_NAME } from "@/constants";
import { buildUser, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { pageOverflow } from "@/lib/overflow";
import {
  buildCatalogReport,
  type CatalogReportStub,
  fail,
  homeTilesModule,
  type HomeTilesOptions,
  type MockApi,
  type MockResponse,
  reportAnswer,
  reportCatalogModule,
  ReportCatalogState,
  reportQuestionModule,
  schoolOrganizationModule,
} from "@/mocks";

/**
 * The home page's figures and the question panel against a stubbed API. What a figure counts, and
 * which report a question is read as, are the API suites' job (`apps/reporting_analytics`).
 */

const RUNNER: PermissionKey[] = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "school.settings.view",
  "reports.report.run",
  "reports.dashboard.view",
];
const ASKER: PermissionKey[] = [...RUNNER, "reports.nl-query.query"];

const METHOD_REPORT = "Fee collection by payment method";
const METHOD_KEY = "fees.collection-by-method";
const QUESTION = "What did we collect last month?";
const NORTH = { id: uuid(), label: "North campus" };
const ROWS = [{ method: "cash", count: 12, total: "1500.00" }];

const byMethod: CatalogReportStub = {
  definition: buildCatalogReport({
    filters: [
      {
        name: "campus",
        kind: "reference",
        required: false,
        choices: [],
        minimum: null,
        maximum: null,
        decimal_places: null,
      },
    ],
  }),
  rows: ROWS,
  options: { campus: [NORTH] },
};

const answered = reportAnswer({
  resolved: {
    report_key: METHOD_KEY,
    filters: {},
    period: { name: "last_month" },
    compare: null,
  },
  result: {
    columns: byMethod.definition.columns,
    rows: ROWS,
    totals: null,
    filters: { start_date: "2026-11-01", end_date: "2026-11-30" },
    comparison: null,
    truncated: false,
  },
  suggestions: [],
});
const heldBack = reportAnswer({
  resolved: {
    report_key: METHOD_KEY,
    filters: { campus: null },
    period: { name: "last_month" },
    compare: null,
  },
  result: null,
  suggestions: [],
});
const noMatch = reportAnswer({ resolved: null, result: null, suggestions: [METHOD_KEY] });

function stubHome(mockApi: MockApi): HomeTilesOptions {
  const options: HomeTilesOptions = {
    tiles: [
      {
        tile: {
          key: "attendance.today",
          title: "Attendance today",
          report_key: "attendance.class-summary",
          report_period: "today",
        },
        figures: [
          { key: "absence_rate", kind: "percent", value: "4.50" },
          { key: "unmarked_registers", kind: "integer", value: "3" },
        ],
      },
      {
        tile: {
          key: "fees.collected-this-month",
          title: "Fees collected this month",
          report_key: METHOD_KEY,
          report_period: "this_month",
        },
        figures: [{ key: "total", kind: "money", value: "98765432109.50" }],
      },
    ],
    failing: new Set(),
  };
  mockApi.use(homeTilesModule(options));
  return options;
}

function stubQuestions(mockApi: MockApi, replies: MockResponse[]) {
  const catalog = new ReportCatalogState({ permissions: ASKER, reports: [byMethod] });
  const questions: unknown[] = [];
  mockApi.use(
    schoolOrganizationModule(),
    reportCatalogModule(catalog),
    reportQuestionModule(replies, questions),
  );
  return { catalog, questions };
}

test.describe("someone who may ask for reports", () => {
  test.use({ authUser: buildUser({ permissions: ASKER }) });

  test("one figure that fails leaves the others, and a tile opens its report", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    dashboardPage,
    reportRunnerPage,
  }) => {
    stubQuestions(mockApi, [answered]);
    const home = stubHome(mockApi);
    home.failing.add("attendance.today");
    await dashboardPage.goto();

    const attendance = dashboardPage.todayTile("Attendance today");
    const fees = dashboardPage.todayTile("Fees collected this month");
    await expect(fees).toContainText("98,765,432,109.50");
    await expect(attendance).toContainText("This figure could not be loaded.");

    home.failing.clear();
    await attendance.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(attendance).toContainText("4.5%");
    await expect(attendance).toContainText("Registers not complete: 3");

    await fees.getByRole("link").click();
    await expect(page).toHaveURL(/\/reports\/fees\.collection-by-method\?period=this_month$/);
    await expect(reportRunnerPage.row(METHOD_REPORT, "Cash")).toContainText("1,500.00");
  });

  test("asks a question, reads the rows, and opens the same report", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportCatalogPage,
    reportRunnerPage,
  }) => {
    const { catalog, questions } = stubQuestions(mockApi, [answered]);
    await reportCatalogPage.goto();

    await reportCatalogPage.question.fill(QUESTION);
    await reportCatalogPage.question.press("Enter");

    const answer = reportCatalogPage.answer(METHOD_REPORT);
    await expect(reportRunnerPage.select("Period")).toHaveText("Last month");
    await expect(reportRunnerPage.row(METHOD_REPORT, "Cash")).toContainText("1,500.00");
    expect(questions).toEqual([{ question: QUESTION }]);
    expect(catalog.runs).toEqual([]);
    await expect(page).toHaveURL(/\/reports$/);

    await answer.getByRole("link", { name: "Open this report", exact: true }).click();
    await expect(page).toHaveURL(/\/reports\/fees\.collection-by-method\?period=last_month$/);
    await expect(reportRunnerPage.row(METHOD_REPORT, "Cash")).toContainText("1,500.00");
  });

  test("a campus that was left out is asked for before anything runs", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportCatalogPage,
    reportRunnerPage,
  }) => {
    const { catalog } = stubQuestions(mockApi, [heldBack]);
    await reportCatalogPage.goto();
    await reportCatalogPage.question.fill(QUESTION);
    await reportCatalogPage.question.press("Enter");

    await expect(page.getByText("Not filled in from your question: Campus.")).toBeVisible();
    await expect(reportRunnerPage.table(METHOD_REPORT)).toHaveCount(0);
    expect(catalog.runs).toEqual([]);

    const campus = reportRunnerPage.referenceFilter("Campus");
    await campus.click();
    await page.keyboard.press("Escape");
    await expect(campus).toBeFocused();
    await campus.click();
    await reportRunnerPage.referenceOption(NORTH.label).click();
    await page.getByRole("button", { name: "Run report", exact: true }).click();

    await expect(reportRunnerPage.row(METHOD_REPORT, "Cash")).toBeVisible();
    expect(catalog.runs).toEqual([
      {
        report: METHOD_KEY,
        config: { filters: { campus: NORTH.id }, period: { name: "last_month" } },
      },
    ]);
  });

  test("a refused question is kept, and one with no answer suggests reports", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    reportCatalogPage,
  }) => {
    stubQuestions(mockApi, [fail(429, "Too many requests."), noMatch]);
    await reportCatalogPage.goto();
    await reportCatalogPage.question.fill(QUESTION);
    const ask = page.getByRole("button", { name: "Ask", exact: true });
    await ask.click();

    await expect(page.getByText(/Too many requests/)).toBeVisible();
    await expect(reportCatalogPage.question).toHaveValue(QUESTION);
    await ask.click();

    await reportCatalogPage.suggestions
      .getByRole("link", { name: METHOD_REPORT, exact: true })
      .click();
    await expect(page).toHaveURL(/\/reports\/fees\.collection-by-method$/);
  });
});

test.describe("someone who may run reports but not ask for them", () => {
  test.use({ authUser: buildUser({ permissions: RUNNER }) });

  test("has the list and no question panel", async ({
    mockApi,
    signedIn: _signedIn,
    reportCatalogPage,
  }) => {
    stubQuestions(mockApi, [answered]);
    await reportCatalogPage.goto();

    await expect(reportCatalogPage.report(METHOD_REPORT)).toBeVisible();
    await expect(reportCatalogPage.question).toHaveCount(0);
  });
});

test.describe("on a phone", () => {
  test.use({
    authUser: buildUser({ permissions: ASKER }),
    viewport: { width: 390, height: 844 },
  });

  /** A message key shown in place of its text. */
  const RAW_KEY = /\b(?:app|nav|common|errors|reports|reporting)\.[A-Za-z]/;

  for (const locale of ["en", "ur"]) {
    test(`the figures and a held-back answer fit in ${locale}`, async ({
      page,
      mockApi,
      signedIn: _signedIn,
      dashboardPage,
      reportCatalogPage,
    }) => {
      stubQuestions(mockApi, [heldBack]);
      stubHome(mockApi);
      await page
        .context()
        .addCookies([{ name: LOCALE_COOKIE_NAME, value: locale, url: env.DASHBOARD_URL }]);

      await dashboardPage.goto();
      const figures = page
        .getByRole("region")
        .filter({ has: page.locator('a[href^="/reports/attendance.class-summary"]') });
      await expect(figures).toContainText("98,765,432,109.50");
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ur" ? "rtl" : "ltr");
      await expect(figures).not.toContainText(RAW_KEY, { useInnerText: true });
      expect(await pageOverflow(page), dashboardPage.path).toBeLessThanOrEqual(0);

      await page.goto(reportCatalogPage.path);
      // The panel's field is the only one that takes 300 characters.
      const question = page.locator('input[maxlength="300"]');
      await question.fill("w".repeat(300));
      await question.press("Enter");
      // Found by its warning: a held-back answer has no link to its report.
      const answer = page.getByRole("region").filter({ has: page.getByRole("alert") });
      await expect(answer).toBeVisible();
      await expect(answer).not.toContainText(RAW_KEY, { useInnerText: true });
      if (locale === "ur") {
        for (const text of [METHOD_REPORT, "Last month", "Campus", "Run report"]) {
          await expect(answer).not.toContainText(text, { useInnerText: true });
        }
      }
      expect(await pageOverflow(page), reportCatalogPage.path).toBeLessThanOrEqual(0);
    });
  }
});
