import { ApiError } from "@schoolhub/api-client";

import { INVENTORY_REPORT_URL_FILTERS } from "../inventory-reports-constant";
import {
  inventoryReportFilename,
  inventoryReportKindResets,
  inventoryReportRowLimit,
  inventoryReportTotals,
  toInventoryReportQuery,
} from "../inventory-reports-helper";
import type { InventoryReportFormValues } from "../inventory-reports-type";

const ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
/** Every filter filled, so a kind that lets through one it does not take shows it. */
const FILLED: InventoryReportFormValues = {
  kind: "asset-register",
  campus: ID,
  category: ID,
  status: "lost",
  staff: ID,
  as_of: "2026-12-01",
  from: "2026-11-01",
  to: "2026-11-30",
};

const PERIOD = { campusId: ID, dateFrom: "2026-11-01", dateTo: "2026-11-30" };

describe("toInventoryReportQuery", () => {
  it.each([
    ["asset-register", { campusId: ID, assetCategoryId: ID, status: "lost", holderStaffId: ID }],
    ["stock-valuation", { campusId: ID, asOf: "2026-12-01" }],
    ["stock-consumption", PERIOD],
    ["procurement", PERIOD],
    ["procurement-spend", PERIOD],
    ["audit-variance", PERIOD],
    ["maintenance-cost", PERIOD],
  ])("keeps only the filters %s takes", (kind, filters) => {
    expect(toInventoryReportQuery({ ...FILLED, kind })).toEqual({ kind, ...filters });
  });

  it("refuses a period that ends before it starts, and allows one day", () => {
    const values = { ...FILLED, kind: "procurement", from: "2026-11-02" };
    expect(toInventoryReportQuery({ ...values, to: "2026-11-01" })).toBeNull();
    expect(toInventoryReportQuery({ ...values, to: "2026-11-02" })).not.toBeNull();
  });

  it("refuses a kind the API does not have, an object's own keys included", () => {
    expect(toInventoryReportQuery({ ...FILLED, kind: "constructor" })).toBeNull();
  });
});

describe("inventoryReportKindResets", () => {
  it.each([
    ["asset-register", { as_of: "", from: "", to: "" }],
    ["stock-valuation", { category: "", status: "", staff: "", from: "", to: "" }],
    ["procurement", { category: "", status: "", staff: "", as_of: "" }],
    ["unknown", {}],
  ])("blanks what %s does not take", (kind, resets) => {
    expect(inventoryReportKindResets(kind)).toEqual(resets);
  });
});

describe("the URL filters", () => {
  it.each([
    ["kind", "procurement", "payroll"],
    ["campus", ID, "main"],
    ["status", "lost", "stolen"],
    ["as_of", "2026-12-01", "yesterday"],
  ] as const)("%s takes %s and drops %s", (key, valid, invalid) => {
    expect(INVENTORY_REPORT_URL_FILTERS[key].isValid(valid)).toBe(true);
    expect(INVENTORY_REPORT_URL_FILTERS[key].isValid(invalid)).toBe(false);
  });
});

describe("inventoryReportTotals", () => {
  it("keeps the decimal strings", () => {
    expect(inventoryReportTotals({ totals: { cost: "7000.00", tax: null } })).toEqual({
      cost: "7000.00",
    });
  });

  it("is empty without totals", () => {
    expect(inventoryReportTotals(undefined)).toEqual({});
    expect(inventoryReportTotals({ totals: null })).toEqual({});
  });
});

describe("inventoryReportRowLimit", () => {
  const refusal = (status: number, meta: Record<string, unknown>) =>
    new ApiError({ code: "domain_rule_violation", message: "No", status, url: "/x", meta });

  it("reads the limit off the 422 only", () => {
    expect(inventoryReportRowLimit(refusal(422, { row_limit: 1000 }))).toBe(1000);
    expect(inventoryReportRowLimit(refusal(400, { row_limit: 1000 }))).toBeNull();
    expect(inventoryReportRowLimit(refusal(422, {}))).toBeNull();
    expect(inventoryReportRowLimit(new Error("No"))).toBeNull();
  });
});

describe("inventoryReportFilename", () => {
  it("names the kind, and the day it is for when it has one", () => {
    expect(inventoryReportFilename({ kind: "asset-register" }, "pdf")).toBe(
      "inventory-report-asset-register.pdf",
    );
    expect(inventoryReportFilename({ kind: "stock-valuation", asOf: "2026-12-01" }, "csv")).toBe(
      "inventory-report-stock-valuation-2026-12-01.csv",
    );
    expect(inventoryReportFilename({ kind: "procurement", dateTo: "2026-11-30" }, "xlsx")).toBe(
      "inventory-report-procurement-2026-11-30.xlsx",
    );
  });
});
