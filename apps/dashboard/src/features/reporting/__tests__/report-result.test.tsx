import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import type { CatalogRun, ReportColumn, ReportDefinition } from "@/services";
import {
  byMethod,
  byMethodRun,
  EXPORT_JOB_ID,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import { renderWithClient, setUrl } from "@/test-utils";
import {
  exportJob,
  exportReport,
  fetchExportDownloadUrl,
  fetchJob,
  fetchReport,
  findReportTable,
  refusal,
  renderRunner,
  Runner,
  stubReport,
  stubReporting,
} from "./reporting-test-support";

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), dismiss: jest.fn() },
}));

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportingServicesMock: () => unknown }>("./reporting-services-mock")
    .reportingServicesMock(),
);

const COMPARISON: NonNullable<CatalogRun["comparison"]> = {
  start_date: "2026-11-01",
  end_date: "2026-11-30",
  rows: [
    { method: "cash", count: 10, total: "1000.00" },
    { method: "cheque", count: 1, total: "250.00" },
  ],
  totals: null,
};

const headers = () => screen.getAllByRole("columnheader").map((header) => header.textContent);
const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
const chart = () => screen.queryByRole("img", { name: /^Chart of/ });

/** Urdu and an emoji. */
const MIXED_TEXT = "\u0627\u0686\u06BE\u0627 \u{1F600}";

/** A run of one row, with one column of the kind under test. */
function oneCell(column: ReportColumn, value: unknown): [ReportDefinition, CatalogRun] {
  const columns = [column];
  return [
    byMethod({ columns, chart: null, compare_on: null }),
    byMethodRun({ columns, rows: [{ [column.key]: value }] }),
  ];
}

/** `fees.collection-by-day` over `count` days; the last has no figure. */
function byDay(count: number): [ReportDefinition, CatalogRun] {
  const columns: ReportColumn[] = [
    { key: "day", kind: "date" },
    { key: "total", kind: "money" },
  ];
  const rows = Array.from({ length: count }, (_, index) => ({
    day: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10),
    total: index === count - 1 ? null : "10.00",
  }));
  return [
    byMethod({ columns, chart: { kind: "line", x: "day", series: ["total"] }, compare_on: null }),
    byMethodRun({ columns, rows }),
  ];
}

describe("a finished run", () => {
  beforeEach(() => {
    stubReporting("/reports/fees.collection-by-method");
  });

  it("draws one series, named for assistive tech, above the table", async () => {
    renderRunner();
    await findReportTable();

    expect(chart()).toHaveAccessibleName(
      "Chart of Fee collection by payment method: Total. The table below holds the same figures.",
    );
    expect(chart()?.querySelectorAll(".recharts-bar")).toHaveLength(1);
  });

  it("draws a line for a report over days", async () => {
    stubReport(...byDay(2));
    renderRunner();
    await findReportTable();

    expect(chart()?.querySelectorAll(".recharts-line")).toHaveLength(1);
    await waitFor(() => {
      expect(chart()?.querySelector(".recharts-line-dot")).toBeInTheDocument();
    });
    expect(chart()?.style.minWidth).toBe("8rem");
  });

  it("draws a year of days as a plain line that fits the page", async () => {
    stubReport(...byDay(366));
    renderRunner();
    await findReportTable();

    expect(chart()?.querySelectorAll(".recharts-line")).toHaveLength(1);
    expect(chart()?.querySelector(".recharts-line-dot")).not.toBeInTheDocument();
    expect(chart()?.style.minWidth).toBe("");
  });

  it("leaves out a line longer than the longest range", async () => {
    stubReport(...byDay(367));
    renderRunner();
    await findReportTable();

    expect(chart()).not.toBeInTheDocument();
    expect(screen.getByText(/it can show at most 366 rows/)).toBeInTheDocument();
  });

  it("comparison draws two series", async () => {
    stubReport(byMethod(), byMethodRun({ comparison: COMPARISON }));
    renderRunner();
    await findReportTable();

    expect(chart()?.querySelectorAll(".recharts-bar")).toHaveLength(2);
    expect(chart()).toHaveAccessibleName(/December 1st, 2026.*November 1st, 2026/);
    expect(
      screen.getByText("Compared with November 1st, 2026 to November 30th, 2026"),
    ).toBeInTheDocument();
  });

  it("shows both periods in the table, keeping what only one of them has", async () => {
    stubReport(byMethod(), byMethodRun({ comparison: COMPARISON }));
    renderRunner();
    await findReportTable();

    expect(headers()).toEqual([
      "Payment method",
      "Count",
      "Count (earlier period)",
      "Total",
      "Total (earlier period)",
    ]);
    expect(screen.getAllByRole("row").slice(1).map(cells)).toEqual([
      ["Cash", "12", "10", "1,500.00", "1,000.00"],
      ["Bank transfer", "3", "—", "900.50", "—"],
      ["Cheque", "—", "1", "—", "250.00"],
    ]);
  });

  it("leaves out bars that could not be read", async () => {
    const rows = Array.from({ length: 41 }, () => ({ method: "cash", count: 1, total: "1.00" }));
    stubReport(byMethod(), byMethodRun({ rows }));
    renderRunner();
    await findReportTable();

    expect(chart()).not.toBeInTheDocument();
    expect(screen.getByText(/There is no chart: it can show at most 40 rows/)).toBeInTheDocument();
  });

  it("empty report shows columns", async () => {
    stubReport(byMethod(), byMethodRun({ rows: [] }));
    renderRunner();
    await findReportTable();

    expect(headers()).toEqual(["Payment method", "Count", "Total"]);
    expect(screen.getByText("No rows")).toBeInTheDocument();
    expect(chart()).not.toBeInTheDocument();
  });

  it("cut-off list says so and offers export only to those who may export", async () => {
    const run = byMethodRun({ truncated: true, totals: { issues: 4 }, comparison: COMPARISON });
    stubReport(byMethod(), run);
    renderRunner();
    await findReportTable();

    expect(screen.getByText("The list is cut off at 1,000 rows")).toBeInTheDocument();
    expect(screen.getByText(/Export the report to get every row/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
    expect(chart()).not.toBeInTheDocument();
    expect(screen.queryByText("Totals")).not.toBeInTheDocument();
    expect(headers()).toEqual(["Payment method", "Count", "Total"]);
  });

  it("does not tell someone who may not export to export a cut-off list", async () => {
    stubReport(byMethod({ can_export: false }), byMethodRun({ truncated: true }));
    renderRunner();
    await findReportTable();

    expect(screen.getByText(/Narrow the filters to see the rest/)).toBeInTheDocument();
    expect(screen.queryByText(/Export/)).not.toBeInTheDocument();
  });

  it("shows the server's totals under their own names", async () => {
    stubReport(
      byMethod(),
      byMethodRun({
        totals: {
          issues: 1204,
          fines_paid_amount: "1500",
          loss_rate: "0.0125",
          issues_per_active_student: null,
          brand_new_total: 2,
        },
      }),
    );
    renderRunner();
    await findReportTable();

    const fact = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
    expect(fact("Issues")).toBe("1,204");
    expect(fact("Paid fines, amount")).toBe("1,500.00");
    expect(fact("Loss rate")).toBe("1.25%");
    expect(fact("Issues per active student")).toBe("—");
    expect(fact("Brand new total")).toBe("2");
  });

  it.each<[ReportColumn, unknown, string]>([
    // 20:00 UTC on the 20th is 1:00 on the 21st in Karachi; Jest runs in New York.
    [{ key: "submitted_at", kind: "datetime" }, "2026-12-20T20:00:00Z", "Dec 21, 2026, 1:00 AM"],
    [{ key: "issued_on", kind: "date" }, "2026-12-20", "December 20th, 2026"],
    [{ key: "month", kind: "date" }, "2026-12-01", "December 2026"],
    [{ key: "attendance_rate", kind: "percent" }, "87.50", "87.5%"],
    [{ key: "average_score", kind: "decimal" }, "1234.5", "1,234.5"],
    [{ key: "is_duplicate", kind: "boolean" }, false, "No"],
    [{ key: "overdrawn", kind: "boolean" }, true, "Yes"],
    [{ key: "status", kind: "enum" }, "offer_lapsed", "Offer lapsed"],
    [{ key: "status", kind: "enum" }, "brand_new", "Brand new"],
    [{ key: "locale", kind: "text" }, "ur", "Urdu"],
    [{ key: "approved_by", kind: "user" }, "", "—"],
    [{ key: "remarks", kind: "text" }, MIXED_TEXT, MIXED_TEXT],
  ])("prints %j", async (column, value, shown) => {
    stubReport(...oneCell(column, value));
    renderRunner();

    const row = within(await findReportTable()).getAllByRole("row")[1];
    // Newer browsers put a narrow no-break space before AM.
    expect((row?.textContent ?? "").replaceAll("\u202F", " ")).toBe(shown);
  });
});

describe("exporting a run", () => {
  beforeEach(() => {
    stubReporting("/reports/fees.collection-by-method");
    exportReport.mockResolvedValue({ jobId: EXPORT_JOB_ID });
    fetchJob.mockResolvedValue(exportJob("succeeded"));
    fetchExportDownloadUrl.mockResolvedValue("https://storage.test/report.csv");
  });

  it("export hidden without export key", async () => {
    stubReport(byMethod({ can_export: false }));
    renderRunner();
    await findReportTable();

    expect(screen.queryByRole("group", { name: "Export the report" })).not.toBeInTheDocument();
  });

  it("offers only the formats the report has", async () => {
    stubReport(byMethod({ formats: ["csv", "xlsx"] }));
    renderRunner();
    await findReportTable();

    expect(screen.getByRole("button", { name: "Export XLSX" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export PDF" })).not.toBeInTheDocument();
  });

  it("export keeps its own file name after switching report", async () => {
    const names: string[] = [];
    const click = jest
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function record(this: HTMLAnchorElement) {
        names.push(this.download);
      });
    let accept: (job: { jobId: string }) => void = () => undefined;
    exportReport.mockReturnValue(
      new Promise((resolve) => {
        accept = resolve;
      }),
    );
    const view = renderWithClient(<Runner reportKey="fees.collection-by-method" />);
    await findReportTable();
    await userEvent.setup().click(screen.getByRole("button", { name: "Export CSV" }));

    fetchReport.mockResolvedValue(byMethod({ key: "fees.collection-by-cashier" }));
    setUrl("/reports/fees.collection-by-cashier");
    view.rerender(<Runner reportKey="fees.collection-by-cashier" />);
    await screen.findByRole("heading", { name: "Fee collection by cashier", level: 1 });
    expect(await screen.findByRole("button", { name: "Export CSV" })).toBeEnabled();
    accept({ jobId: EXPORT_JOB_ID });

    await waitFor(() => {
      expect(names).toEqual(["fees-collection-by-method-2026-12-01-to-2026-12-31.csv"]);
    });
    expect(fetchExportDownloadUrl).toHaveBeenCalledWith(EXPORT_JOB_ID);
    click.mockRestore();
  });

  it("sends one export for a double press, and a new key for the next press", async () => {
    let fail: (error: Error) => void = () => undefined;
    exportReport.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    renderRunner();
    await findReportTable();
    const user = userEvent.setup();

    await user.dblClick(screen.getByRole("button", { name: "Export PDF" }));
    fail(refusal(0, "network_error"));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledTimes(1);
    });
    expect(exportReport).toHaveBeenCalledTimes(1);
    await user.click(await screen.findByRole("button", { name: "Export PDF" }));

    expect(exportReport).toHaveBeenCalledTimes(2);
    const keys = exportReport.mock.calls.map((call) => call[3]);
    expect(new Set(keys).size).toBe(2);
  });

  it("shows why too many exports are refused, and does not try again", async () => {
    exportReport.mockRejectedValue(refusal(429, "too_many_exports"));
    renderRunner();
    await findReportTable();

    await userEvent.setup().click(screen.getByRole("button", { name: "Export CSV" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Too many exports are being made, by you or by your school. Try again when one is ready.",
      );
    });
    expect(exportReport).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("button", { name: "Export CSV" })).toBeEnabled();
  });
});
