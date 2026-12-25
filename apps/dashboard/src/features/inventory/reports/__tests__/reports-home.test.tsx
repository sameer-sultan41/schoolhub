import { ApiError } from "@schoolhub/api-client";
import { cleanup, screen, waitFor, within } from "@testing-library/react";

import { schoolToday } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type InventoryReportRun } from "@/services";
import { categoryRecord } from "@/services/modules/inventory/asset-categories/__tests__/asset-categories-fixtures";
import { CAMPUS_ID, STAFF_ID } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  ASSET_REGISTER_ROW,
  AUDIT_VARIANCE_ROW,
  MAINTENANCE_COST_ROW,
  PROCUREMENT_ROW,
  PROCUREMENT_SPEND_ROW,
  STOCK_CONSUMPTION_ROW,
  STOCK_VALUATION_ROW,
} from "@/services/modules/inventory/inventory-reports/__tests__/inventory-reports-fixtures";
import { pick, urlParam } from "@/test-fixtures/list-screen";

import {
  CATEGORY_ID,
  LOOKUPS,
  REGISTER_RUN,
  renderReports,
  reports,
  tooLarge,
} from "./reports-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ inventoryServicesMock: () => unknown }>(
      "@/features/inventory/__tests__/inventory-services-mock",
    )
    .inventoryServicesMock(),
);

const PERIOD = "&from=2026-11-01&to=2026-11-30";
const DATES = { dateFrom: "2026-11-01", dateTo: "2026-11-30" };

interface KindCase {
  label: string;
  search: string;
  query: object;
  run: InventoryReportRun;
  /** The body row's cells, in the columns' order. */
  cells: string[];
  /** The totals, as label and figure. */
  totals: string[];
}

const KINDS: KindCase[] = [
  {
    label: "Asset register",
    search: `&category=${CATEGORY_ID}&status=assigned&staff=${STAFF_ID}`,
    query: { assetCategoryId: CATEGORY_ID, status: "assigned", holderStaffId: STAFF_ID },
    run: REGISTER_RUN,
    cells: [
      "AST-0007",
      "Projector",
      "Electronics",
      "Main Campus",
      "Assigned",
      "Good",
      "Ayesha Khan",
      "—",
      "March 14th, 2026",
      "85,000.00",
      "85,000.00",
    ],
    totals: ["Purchase cost1,234,500.00", "Value1,200,000.00"],
  },
  {
    label: "Stock valuation",
    search: "&as_of=2026-11-30",
    query: { asOf: "2026-11-30" },
    run: { kind: "stock-valuation", rows: [STOCK_VALUATION_ROW], totals: { value: "99000.00" } },
    cells: ["PAPER-A4", "A4 paper", "Main Campus", "40 ream", "1,250.50", "50,020.00"],
    totals: ["Value99,000.00"],
  },
  {
    label: "Stock consumption",
    search: PERIOD,
    query: DATES,
    run: {
      kind: "stock-consumption",
      rows: [STOCK_CONSUMPTION_ROW],
      totals: { value: "99000.00" },
    },
    cells: ["Science", "PAPER-A4", "A4 paper", "Main Campus", "12 ream", "15,006.00"],
    totals: ["Value99,000.00"],
  },
  {
    label: "Purchasing by supplier",
    search: PERIOD,
    query: DATES,
    run: {
      kind: "procurement",
      rows: [PROCUREMENT_ROW],
      totals: {
        ordered_value: "1.00",
        received_value: "2.00",
        outstanding_value: "3.00",
        received_not_billed: "4.00",
      },
    },
    cells: [
      "Paper World",
      "Partly received",
      "3",
      "90,000.00",
      "60,000.00",
      "30,000.00",
      "15,000.00",
      "4.5",
    ],
    totals: ["Ordered1.00", "Received2.00", "Still to come3.00", "Received, not billed4.00"],
  },
  {
    label: "Purchasing by category",
    search: PERIOD,
    query: DATES,
    run: {
      kind: "procurement-spend",
      rows: [PROCUREMENT_SPEND_ROW],
      totals: { ordered_value: "1.00", received_value: "2.00", billed_value: "3.00" },
    },
    cells: ["Office supplies", "90,000.00", "60,000.00", "45,000.00"],
    totals: ["Ordered1.00", "Received2.00", "Billed3.00"],
  },
  {
    label: "Stock count differences",
    search: PERIOD,
    query: DATES,
    run: {
      kind: "audit-variance",
      rows: [AUDIT_VARIANCE_ROW],
      totals: { variance_value: "-9000.00" },
    },
    cells: [
      "December 1st, 2026",
      "Main Campus",
      "PAPER-A4",
      "A4 paper",
      "42",
      "40",
      "-2",
      "1,250.50",
      "-2,501.00",
    ],
    totals: ["Value of the difference-9,000.00"],
  },
  {
    label: "Maintenance cost",
    search: PERIOD,
    query: DATES,
    run: {
      kind: "maintenance-cost",
      rows: [MAINTENANCE_COST_ROW],
      totals: { cost: "1.00", tax: "2.00" },
    },
    cells: [
      "AST-0007",
      "Projector",
      "Electronics",
      "Main Campus",
      "2",
      "7,000.00",
      "350.00",
      "6.5",
    ],
    totals: ["Cost1.00", "Tax2.00"],
  },
];

const cellTexts = (table: HTMLElement) =>
  within(table)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);

beforeEach(() => {
  jest.clearAllMocks();
  reports.fetchReport.mockResolvedValue(REGISTER_RUN);
});

describe("inventory reports", () => {
  it.each(KINDS)(
    "$label is asked for with its own filters and shows its rows and the server's totals",
    async ({ label, search, query, run, cells, totals }) => {
      reports.fetchReport.mockResolvedValue(run);
      await renderReports(
        `/inventory/reports?kind=${run.kind}&campus=${CAMPUS_ID}${search}`,
        ...LOOKUPS,
      );

      const table = await screen.findByRole("table", { name: `${label} report` });
      expect(cellTexts(table)).toEqual(cells);
      expect(reports.fetchReport).toHaveBeenLastCalledWith({
        kind: run.kind,
        campusId: CAMPUS_ID,
        ...query,
      });
      const shown = within(screen.getByRole("group", { name: "Totals" })).getAllByRole("term");
      expect(shown.map((term) => term.parentElement?.textContent)).toEqual(totals);
    },
  );

  it("opens on the asset register with no filters for a bare link", async () => {
    await renderReports("/inventory/reports");

    expect(await screen.findByRole("table", { name: "Asset register report" })).toBeInTheDocument();
    expect(reports.fetchReport).toHaveBeenLastCalledWith({ kind: "asset-register" });
  });

  it("names the use that has no department", async () => {
    reports.fetchReport.mockResolvedValue({
      kind: "stock-consumption",
      rows: [{ ...STOCK_CONSUMPTION_ROW, department_id: null, department: "" }],
      totals: { value: "15006.00" },
    });
    await renderReports("/inventory/reports?kind=stock-consumption");
    expect(await screen.findByRole("cell", { name: "No department" })).toBeInTheDocument();
  });

  it("names the spend that has no expense category", async () => {
    reports.fetchReport.mockResolvedValue({
      kind: "procurement-spend",
      rows: [{ ...PROCUREMENT_SPEND_ROW, expense_category_id: null, expense_category: "" }],
      totals: {},
    });
    await renderReports("/inventory/reports?kind=procurement-spend");
    expect(await screen.findByRole("cell", { name: "No category" })).toBeInTheDocument();
  });

  it("shows a figure the school never recorded as empty, not as zero", async () => {
    reports.fetchReport.mockResolvedValue({
      ...REGISTER_RUN,
      rows: [{ ...ASSET_REGISTER_ROW, purchase_date: null, purchase_cost: null, value: null }],
    } as InventoryReportRun);
    await renderReports("/inventory/reports");

    const table = await screen.findByRole("table", { name: "Asset register report" });
    expect(cellTexts(table).slice(-3)).toEqual(["—", "—", "—"]);
  });

  it("shows no totals over an empty report", async () => {
    reports.fetchReport.mockResolvedValue({
      kind: "asset-register",
      rows: [],
      totals: { purchase_cost: "0.00", value: "0.00" },
    });
    await renderReports("/inventory/reports");

    expect(await screen.findByText("No rows match these dates and filters.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Totals" })).not.toBeInTheDocument();
  });

  it("writes a picked report and its filters to the URL, and drops what it does not take", async () => {
    const user = await renderReports(
      `/inventory/reports?status=lost&staff=${STAFF_ID}&category=${CATEGORY_ID}`,
      ...LOOKUPS,
    );
    await screen.findByRole("table", { name: "Asset register report" });
    await pick(user, "Campus", "Main Campus");
    expect(urlParam("campus")).toBe(CAMPUS_ID);

    reports.fetchReport.mockResolvedValue({
      kind: "stock-valuation",
      rows: [STOCK_VALUATION_ROW],
      totals: { value: "50020.00" },
    });
    await pick(user, "Report", "Stock valuation");

    expect(
      await screen.findByRole("table", { name: "Stock valuation report" }),
    ).toBeInTheDocument();
    expect(["kind", "campus", "status", "staff", "category"].map(urlParam)).toEqual([
      "stock-valuation",
      CAMPUS_ID,
      null,
      null,
      null,
    ]);
    expect(reports.fetchReport).toHaveBeenLastCalledWith({
      kind: "stock-valuation",
      campusId: CAMPUS_ID,
    });
  });

  it("narrows the register by category, status and holder", async () => {
    const user = await renderReports("/inventory/reports", ...LOOKUPS);
    await screen.findByRole("combobox", { name: "Category" });
    await pick(user, "Category", "Electronics");
    await pick(user, "Status", "Lost");
    await user.click(screen.getByRole("button", { name: "Held by staff member" }));
    await user.click(await screen.findByRole("button", { name: /Ayesha Khan/ }));

    await waitFor(() => {
      expect(reports.fetchReport).toHaveBeenLastCalledWith({
        kind: "asset-register",
        assetCategoryId: CATEGORY_ID,
        status: "lost",
        holderStaffId: STAFF_ID,
      });
    });
  });

  it("offers a valuation day no later than the school's today", async () => {
    await renderReports("/inventory/reports?kind=stock-valuation", ...LOOKUPS);

    await waitFor(() => {
      expect(screen.getByLabelText("As of")).toHaveAttribute("max", schoolToday());
    });
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Status" })).not.toBeInTheDocument();
  });

  it("says which lists the viewer may not read, and reads none of them", async () => {
    await renderReports("/inventory/reports");

    expect(await screen.findByText("You do not have access to campuses.")).toBeInTheDocument();
    expect(screen.getByText("You do not have access to asset categories.")).toBeInTheDocument();
    expect(screen.getByText("You do not have access to the staff list.")).toBeInTheDocument();
    expect(Services.dashboard.fetchCampuses).not.toHaveBeenCalled();
    expect(Services.assetCategories.fetchAssetCategories).not.toHaveBeenCalled();
  });

  it("says so when it lists only some of the categories", async () => {
    await renderReports("/inventory/reports", ...LOOKUPS);
    await screen.findByRole("combobox", { name: "Category" });
    expect(screen.queryByText(/categories are listed/)).not.toBeInTheDocument();
    cleanup();

    jest.mocked(Services.assetCategories.fetchAssetCategories).mockResolvedValueOnce({
      items: [categoryRecord()],
      isTruncated: true,
    });
    await renderReports("/inventory/reports", ...LOOKUPS);
    expect(await screen.findByText("Only the first 1 categories are listed.")).toBeInTheDocument();
  });

  it("says the dates are backwards rather than asking for the report", async () => {
    await renderReports("/inventory/reports?kind=procurement&from=2026-12-02&to=2026-12-01");

    expect(await screen.findByText("These dates can't run")).toBeInTheDocument();
    expect(reports.fetchReport).not.toHaveBeenCalled();
  });

  it("shows a refused filter's own reason, and runs again on Try again", async () => {
    reports.fetchReport.mockRejectedValueOnce(
      new ApiError({
        status: 400,
        code: "validation_error",
        message: "Bad filter",
        url: "/inventory/reports/stock-valuation",
        details: [{ field: "as_of", issue: "The date cannot be in the future." }],
      }),
    );
    const user = await renderReports("/inventory/reports");

    expect(await screen.findByText("The date cannot be in the future.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table", { name: "Asset register report" })).toBeInTheDocument();
  });

  it("tells a viewer without the export key to narrow a report that is too large", async () => {
    reports.fetchReport.mockRejectedValue(tooLarge());
    await renderReports("/inventory/reports");

    expect(await screen.findByText(/more than 1,000 rows.*Narrow the dates/)).toBeInTheDocument();
    expect(screen.getByText("Too large to show")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Export/ })).not.toBeInTheDocument();
  });
});
