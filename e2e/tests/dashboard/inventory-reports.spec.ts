import type { PermissionKey } from "@schoolhub/types";
import { expect, test } from "@/fixtures";
import { buildUser, ORG_IDS, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import {
  buildAssetCategory,
  buildCampus,
  type InventoryMaintenanceInsight,
  type InventoryReorderInsight,
  type InventoryReportRowRecords,
  type InventoryReportsOptions,
  inventoryReportsModule,
  InventoryReportsState,
  inventorySetupModule,
  jobsModule,
  type MockApi,
  REPORT_EXPORT_GLOB,
  schoolOrganizationModule,
} from "@/mocks";

/**
 * The inventory reports and insights against a stubbed API: each of the seven reports is opened,
 * narrowed to a campus and exported through its job, and the two insights show their figures and
 * disappear when the school has them off.
 *
 * What this proves is the dashboard's half. The figures, the filters and who may read which campus
 * are the API's own suite's job (`apps/api/apps/inventory_assets/{reports,insights}/tests`).
 */

const MAIN = buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" });
const NORTH = buildCampus({ id: ORG_IDS.northCampus, name: "North Campus", is_primary: false });

const VIEW: PermissionKey[] = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "school.campus.view",
  "school.settings.view",
  "inventory.asset-category.view",
  "inventory.report.view",
  "inventory.insight.view",
];
const EXPORTER: PermissionKey[] = [...VIEW, "inventory.report.export"];

const PAPER = { stock_item_id: uuid(), sku: "PAPER-A4", item: "A4 paper", unit: "ream" };
const PROJECTOR = { asset_tag: "AST-00001", name: "Projector", category: "Electronics" };
const HEATER = { asset_tag: "AST-00002", name: "Heater", category: "Electronics" };

const register = {
  status: "in_store" as const,
  condition: "good" as const,
  holder: "",
  supplier: "Paper World",
  purchase_date: "2026-03-14",
};

const rows: InventoryReportRowRecords = {
  "asset-register": [
    {
      ...PROJECTOR,
      ...register,
      campus: MAIN.name,
      purchase_cost: "85000.00",
      value: "85000.00",
    },
    { ...HEATER, ...register, campus: NORTH.name, purchase_cost: "12000.50", value: "12000.50" },
  ],
  "stock-valuation": [
    {
      ...PAPER,
      campus: NORTH.name,
      quantity: "40.00",
      average_cost: "1250.50",
      value: "50020.00",
    },
  ],
  "stock-consumption": [
    {
      ...PAPER,
      campus: NORTH.name,
      department_id: null,
      department: "",
      quantity: "12.00",
      value: "15006.00",
    },
  ],
  procurement: [
    {
      supplier_id: uuid(),
      supplier: "Paper World",
      status: "partially_received",
      order_count: 3,
      ordered_value: "90000.00",
      received_value: "60000.00",
      outstanding_value: "30000.00",
      received_not_billed: "15000.00",
      average_lead_days: "4.5",
    },
  ],
  "procurement-spend": [
    {
      expense_category_id: null,
      expense_category: "",
      ordered_value: "90000.00",
      received_value: "60000.00",
      billed_value: "45000.00",
    },
  ],
  "audit-variance": [
    {
      stock_audit_id: uuid(),
      closed_on: "2026-12-01",
      campus: NORTH.name,
      stock_item_id: PAPER.stock_item_id,
      sku: PAPER.sku,
      item: PAPER.item,
      expected_quantity: "42.00",
      counted_quantity: "40.00",
      variance: "-2.00",
      unit_cost: "1250.50",
      variance_value: "-2501.00",
    },
  ],
  "maintenance-cost": [
    {
      ...HEATER,
      campus: NORTH.name,
      completed_work: 2,
      cost: "7000.00",
      tax: "350.00",
      days_out_of_service: "6.5",
    },
  ],
};

/** Each report after the first: its name, and a row it shows for the North campus. */
const OTHER_REPORTS = [
  { kind: "stock-valuation", report: "Stock valuation", cells: ["A4 paper", "50,020.00"] },
  { kind: "stock-consumption", report: "Stock consumption", cells: ["No department", "12 ream"] },
  { kind: "procurement", report: "Purchasing by supplier", cells: ["Paper World", "30,000.00"] },
  { kind: "procurement-spend", report: "Purchasing by category", cells: ["No category"] },
  { kind: "audit-variance", report: "Stock count differences", cells: ["A4 paper", "-2,501.00"] },
  { kind: "maintenance-cost", report: "Maintenance cost", cells: ["Heater", "7,000.00"] },
];

const reorder: InventoryReorderInsight = {
  stock_item_id: PAPER.stock_item_id,
  sku: PAPER.sku,
  name: PAPER.item,
  unit: PAPER.unit,
  campus_id: MAIN.id,
  campus: MAIN.name,
  current_quantity: "24.00",
  reorder_level: "20.00",
  on_order: "10.00",
  net_use: "180.00",
  history_days: 90,
  insufficient_history: false,
  average_daily_use: "2.0000",
  days_until_empty: "12.0",
  suggested_quantity: 46,
};
const newItem: InventoryReorderInsight = {
  ...reorder,
  stock_item_id: uuid(),
  sku: "INK-BLK",
  name: "Black ink",
  campus_id: NORTH.id,
  campus: NORTH.name,
  history_days: 12,
  insufficient_history: true,
  average_daily_use: null,
  days_until_empty: null,
  suggested_quantity: null,
};
const maintenance: InventoryMaintenanceInsight = {
  asset_id: uuid(),
  asset_tag: PROJECTOR.asset_tag,
  name: PROJECTOR.name,
  campus_id: MAIN.id,
  campus: MAIN.name,
  matched_rules: ["repair_count"],
  repair_count: 4,
  repair_cost: "20000.00",
  purchase_cost: "85000.00",
  repair_cost_ratio: "0.2353",
};

function stubReports(mockApi: MockApi, options: Partial<InventoryReportsOptions> = {}) {
  const state = new InventoryReportsState({
    permissions: EXPORTER,
    campuses: [MAIN, NORTH],
    rows,
    reorder: [reorder, newItem],
    maintenance: [maintenance],
    ...options,
  });
  mockApi.use(
    schoolOrganizationModule({ campuses: [MAIN, NORTH] }),
    inventorySetupModule({ categories: [buildAssetCategory({ name: "Electronics" })] }),
    inventoryReportsModule(state),
    jobsModule(state.jobsOptions()),
  );
  return state;
}

test.describe("a store keeper reading and exporting reports", () => {
  test.use({ authUser: buildUser({ permissions: EXPORTER }) });

  test("opens each report for one campus, with its totals", async ({
    mockApi,
    signedIn: _signedIn,
    inventoryReportsPage,
  }) => {
    const state = stubReports(mockApi);
    await inventoryReportsPage.goto();
    await expect(inventoryReportsPage.row("Asset register", "Projector")).toBeVisible();
    await expect(inventoryReportsPage.totals).toContainText("97,000.50");

    await inventoryReportsPage.choose("Campus", "North Campus");
    await expect(inventoryReportsPage.row("Asset register", "Projector")).toHaveCount(0);
    await expect(inventoryReportsPage.row("Asset register", "Heater")).toBeVisible();
    await expect(inventoryReportsPage.totals).toContainText("12,000.50");

    for (const { kind, report, cells } of OTHER_REPORTS) {
      await inventoryReportsPage.choose("Report", report);
      for (const cell of cells) {
        await expect(inventoryReportsPage.table(report)).toContainText(cell);
      }
      expect(state.runs.at(-1)).toEqual({ kind, params: { campus_id: NORTH.id } });
    }
  });

  test("exports the report on screen and downloads the job's file", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    inventoryReportsPage,
  }) => {
    const state = stubReports(mockApi);
    await page.route(REPORT_EXPORT_GLOB, (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/csv",
        headers: { "content-disposition": 'attachment; filename="procurement.csv"' },
        body: "Supplier\n",
      }),
    );
    await inventoryReportsPage.goto({
      path: "/inventory/reports?kind=procurement&from=2026-11-01&to=2026-11-30",
    });
    await expect(inventoryReportsPage.row("Purchasing by supplier", "Paper World")).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await inventoryReportsPage.exportButton("CSV").click();
    const download = await downloadPromise;

    expect(state.exports).toEqual([
      {
        kind: "procurement",
        params: { date_from: "2026-11-01", date_to: "2026-11-30", format: "csv" },
        key: expect.stringMatching(/.+/),
      },
    ]);
    expect(Object.values(state.files)).toEqual([download.url()]);
  });

  test("a report too large to show is offered as an export", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    inventoryReportsPage,
  }) => {
    const state = stubReports(mockApi, { rowLimit: 1 });
    await inventoryReportsPage.goto();

    await expect(page.getByText("Too large to show — export instead")).toBeVisible();
    await inventoryReportsPage.exportButton("XLSX").click();
    await expect.poll(() => state.exports.map((call) => call.params)).toEqual([{ format: "xlsx" }]);
  });

  test("the reports and the insights fit a phone without a sideways page scroll", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    inventoryReportsPage,
    inventoryInsightsPage,
  }) => {
    stubReports(mockApi);
    await page.setViewportSize({ width: 375, height: 812 });

    const screens = [
      {
        screen: inventoryReportsPage,
        loaded: inventoryReportsPage.row("Asset register", "Projector"),
      },
      { screen: inventoryInsightsPage, loaded: inventoryInsightsPage.row("Projector") },
    ];
    for (const { screen, loaded } of screens) {
      await screen.goto();
      await expect(loaded).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${screen.path} is wider than the phone`).toBeLessThanOrEqual(0);
    }
  });
});

test.describe("a viewer of reports and insights", () => {
  test.use({ authUser: buildUser({ permissions: VIEW }) });

  test("reads a report but is offered no export", async ({
    mockApi,
    signedIn: _signedIn,
    inventoryReportsPage,
  }) => {
    stubReports(mockApi, { permissions: VIEW });
    await inventoryReportsPage.goto();

    await expect(inventoryReportsPage.row("Asset register", "Projector")).toBeVisible();
    await expect(inventoryReportsPage.exportButton("CSV")).toHaveCount(0);
  });

  test("sees the figures behind each insight, for one campus at a time", async ({
    mockApi,
    signedIn: _signedIn,
    inventoryInsightsPage,
  }) => {
    stubReports(mockApi, { permissions: VIEW });
    await inventoryInsightsPage.goto();

    await expect(inventoryInsightsPage.row("A4 paper")).toContainText("46 ream");
    await expect(inventoryInsightsPage.row("Black ink")).toContainText(
      "Not enough history (12 days)",
    );
    await expect(inventoryInsightsPage.row("Projector")).toContainText("23.5%");

    await inventoryInsightsPage.chooseCampus("North Campus");
    await expect(inventoryInsightsPage.row("A4 paper")).toHaveCount(0);
    await expect(inventoryInsightsPage.row("Black ink")).toBeVisible();
    await expect(
      inventoryInsightsPage
        .panel("Assets to consider replacing")
        .getByText("No asset matches these rules."),
    ).toBeVisible();
  });

  test("sees only the insight its school has on", async ({
    mockApi,
    signedIn: _signedIn,
    inventoryInsightsPage,
  }) => {
    stubReports(mockApi, { permissions: VIEW, reorder: null });
    await inventoryInsightsPage.goto();

    await expect(inventoryInsightsPage.row("Projector")).toBeVisible();
    await expect(inventoryInsightsPage.panel("Stock to reorder")).toHaveCount(0);
  });

  test("is told when the school has every insight off", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    inventoryInsightsPage,
  }) => {
    stubReports(mockApi, { permissions: VIEW, reorder: null, maintenance: null });
    await inventoryInsightsPage.goto();

    await expect(page.getByText("Insights are turned off")).toBeVisible();
  });
});
